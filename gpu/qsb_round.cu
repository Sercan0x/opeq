#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#include <vector>
#include <chrono>

#define CK(x) do { cudaError_t e = (x); if (e != cudaSuccess) { fprintf(stderr, "cuda %s at %d\n", cudaGetErrorString(e), __LINE__); exit(1); } } while (0)

#include "qsb_common.cuh"

struct Hdr { uint32_t magic, n, k, nc, headLen, restLen, total, pad; uint32_t mid[8]; };
__constant__ Hdr cH;
__constant__ unsigned long long cBin[151][17];
__constant__ uint32_t cCh[150 * 5];

__device__ __forceinline__ void shaFromShared(uint32_t* st, const uint32_t* w) {
  uint32_t blk[16];
  for (int i = 0; i < 16; i++) blk[i] = w[i];
  shaBlock(st, blk);
}

__global__ void __launch_bounds__(128) qsbRound(const uint32_t* __restrict__ tbl, const uint32_t* __restrict__ big, const uint8_t* __restrict__ head, const uint8_t* __restrict__ chunks, const uint8_t* __restrict__ rest,
                      const uint32_t* __restrict__ fixedW, uint32_t fill, uint32_t fixedBlocks,
                      unsigned long long base, uint32_t count, int mode, uint32_t* outb, uint32_t* dbg) {
  __shared__ uint32_t sw[128][17];
  uint32_t idx = blockIdx.x * blockDim.x + threadIdx.x;
  if (idx * QB >= count) return;
  uint32_t* w = sw[threadIdx.x];
  uint32_t zs[QB][8];
  for (int bi = 0; bi < QB; bi++) {
  unsigned long long rank = base + idx * QB + bi;
  uint32_t mask[5] = {0, 0, 0, 0, 0};
  unsigned long long r = rank;
  int top = cH.n;
  for (int i = cH.k; i >= 1; i--) {
    int c = i - 1;
    while (c + 1 < top && cBin[c + 1][i] <= r) c++;
    mask[c >> 5] |= 1u << (c & 31);
    r -= cBin[c][i];
    top = c;
  }
  uint32_t st[8];
  for (int i = 0; i < 8; i++) st[i] = cH.mid[i];
  uint64_t acc = 0; uint32_t cnt = 0, wi = 0;
#define BITS(v, nb) do { acc = (acc << (nb)) | (v); cnt += (nb); if (cnt >= 32) { cnt -= 32; w[wi] = (uint32_t)(acc >> cnt); if (++wi == 16) { shaBlock(st, w); wi = 0; } } } while (0)
  for (uint32_t i = 0; i < cH.headLen; i++) BITS((uint32_t)head[i], 8);
  for (uint32_t pos = 0; pos < cH.n; pos++) {
    if (mask[pos >> 5] & (1u << (pos & 31))) continue;
    const uint32_t* c = cCh + pos * 5;
    BITS(c[0], 16); BITS(c[1], 16); BITS(c[2], 16); BITS(c[3], 16); BITS(c[4], 16);
  }
  for (uint32_t i = 0; i < fill; i++) BITS((uint32_t)rest[i], 8);
#undef BITS
  for (uint32_t blk = 0; blk < fixedBlocks; blk++) {
    const uint4* q = (const uint4*)(fixedW + blk * 16);
    uint4 a = __ldg(q), b = __ldg(q + 1), c = __ldg(q + 2), d = __ldg(q + 3);
    uint32_t m[16] = {a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w, c.x, c.y, c.z, c.w, d.x, d.y, d.z, d.w};
    shaBlock(st, m);
  }
  uint32_t blk2[16] = {0};
  for (int i = 0; i < 8; i++) blk2[i] = st[i];
  blk2[8] = 0x80000000u; blk2[15] = 256u;
  uint32_t z[8] = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
  shaBlock(z, blk2);
  memcpy(zs[bi], z, 32);
  }
  batchHashes(zs, tbl, big, cH.nc, [&](int bi, uint32_t c, const uint32_t* h) {
    uint32_t o = idx * QB + bi;
    if (o >= count) return;
    unsigned long long rank = base + o;
    if (mode == 1 && o < 64) for (int k = 0; k < 5; k++) dbg[(o * 12 + c) * 5 + k] = h[k];
    bool hit = mode == 2 ? ((hb(h, 0) & 0xf0u) == 0x30u) : mode == 3 ? testLevel(h) : isDer(h);
    if (hit) {
      uint32_t slot = atomicAdd(&outb[0], 1u);
      if (slot < 4096) { outb[1 + 3 * slot] = (uint32_t)rank; outb[2 + 3 * slot] = (uint32_t)(rank >> 32); outb[3 + 3 * slot] = c; }
    }
  });
}

int main(int argc, char** argv) {
  if (argc < 5) { fprintf(stderr, "usage: qsb_round <round.bin> <start rank> <count> <mode: 0 search, 1 debug, 2 easy, 3 test level> [device]\n"); return 2; }
  FILE* f = fopen(argv[1], "rb"); if (!f) { perror("job"); return 2; }
  Hdr h;
  if (fread(&h, sizeof h, 1, f) != 1 || h.magic != 0x51534252u) { fprintf(stderr, "not a round job\n"); return 2; }
  std::vector<uint32_t> tbl(16448);
  std::vector<uint8_t> head(h.headLen), chunks(h.n * 10), rest(h.restLen);
  if (fread(tbl.data(), 4, tbl.size(), f) != tbl.size() || fread(head.data(), 1, head.size(), f) != head.size() || fread(chunks.data(), 1, chunks.size(), f) != chunks.size() || fread(rest.data(), 1, rest.size(), f) != rest.size()) { fprintf(stderr, "short job file\n"); return 2; }
  fclose(f);
  unsigned long long start = strtoull(argv[2], 0, 10), count = strtoull(argv[3], 0, 10);
  int mode = atoi(argv[4]);
  if (argc > 5) CK(cudaSetDevice(atoi(argv[5])));
  static unsigned long long bin[151][17];
  for (int n = 0; n <= 150; n++) for (int k = 0; k <= 16; k++) bin[n][k] = k == 0 ? 1 : n == 0 ? 0 : bin[n - 1][k - 1] + bin[n - 1][k];
  if (start + count < start || start + count > bin[h.n][h.k]) { fprintf(stderr, "ranks must stay below C(n, k) = %llu\n", bin[h.n][h.k]); return 2; }
  CK(cudaMemcpyToSymbol(cH, &h, sizeof h));
  CK(cudaMemcpyToSymbol(cBin, bin, sizeof bin));
  std::vector<uint32_t> ch16(150 * 5);
  for (uint32_t i = 0; i < h.n * 5; i++) ch16[i] = ((uint32_t)chunks[2 * i] << 8) | chunks[2 * i + 1];
  CK(cudaMemcpyToSymbol(cCh, ch16.data(), ch16.size() * 4));
  uint32_t *dTbl, *dOut, *dDbg; uint8_t *dHead, *dChunks, *dRest;
  CK(cudaMalloc(&dTbl, tbl.size() * 4)); CK(cudaMemcpy(dTbl, tbl.data(), tbl.size() * 4, cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dHead, head.size() + 1)); CK(cudaMemcpy(dHead, head.data(), head.size(), cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dChunks, chunks.size())); CK(cudaMemcpy(dChunks, chunks.data(), chunks.size(), cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dRest, rest.size() + 1)); CK(cudaMemcpy(dRest, rest.data(), rest.size(), cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dOut, (1 + 3 * 4096) * 4)); CK(cudaMalloc(&dDbg, 64 * 12 * 5 * 4));
  uint32_t* dBig = getenv("QSB_SMALL") ? nullptr : makeBig(dTbl);
  fprintf(stderr, dBig ? "window table built on the GPU\n" : "small table\n");
  uint32_t varEnd = (h.headLen + 10 * (h.n - h.k)) % 64;
  uint32_t fill = varEnd ? 64 - varEnd : 0;
  if (fill > h.restLen) { fprintf(stderr, "rest too short\n"); return 2; }
  std::vector<uint8_t> tailB(rest.begin() + fill, rest.end());
  tailB.push_back(0x80);
  while (tailB.size() % 64 != 56) tailB.push_back(0);
  unsigned long long bits = (unsigned long long)h.total * 8ull;
  for (int i = 7; i >= 0; i--) tailB.push_back((uint8_t)(bits >> (8 * i)));
  uint32_t fixedBlocks = tailB.size() / 64;
  std::vector<uint32_t> fixedW(tailB.size() / 4);
  for (size_t i = 0; i < fixedW.size(); i++) fixedW[i] = ((uint32_t)tailB[4 * i] << 24) | ((uint32_t)tailB[4 * i + 1] << 16) | ((uint32_t)tailB[4 * i + 2] << 8) | tailB[4 * i + 3];
  uint32_t* dFixed; CK(cudaMalloc(&dFixed, fixedW.size() * 4)); CK(cudaMemcpy(dFixed, fixedW.data(), fixedW.size() * 4, cudaMemcpyHostToDevice));
  fprintf(stderr, "%u fixed tail blocks precomputed, %u variable bytes per try\n", fixedBlocks, h.headLen + 10 * (h.n - h.k) + fill);
  const uint32_t chunk = 1u << 22;
  auto t0 = std::chrono::steady_clock::now();
  unsigned long long done = 0, hits = 0;
  while (done < count) {
    uint32_t n = (uint32_t)((count - done) < chunk ? (count - done) : chunk);
    CK(cudaMemset(dOut, 0, 4));
    qsbRound<<<((n + QB - 1) / QB + 127) / 128, 128>>>(dTbl, dBig, dHead, dChunks, dRest, dFixed, fill, fixedBlocks, start + done, n, mode, dOut, dDbg);
    CK(cudaGetLastError());
    CK(cudaDeviceSynchronize());
    std::vector<uint32_t> o(1 + 3 * 4096);
    CK(cudaMemcpy(o.data(), dOut, o.size() * 4, cudaMemcpyDeviceToHost));
    uint32_t k = o[0] < 4096 ? o[0] : 4096;
    for (uint32_t i = 0; i < k; i++) printf("RHIT %llu %u\n", ((unsigned long long)o[2 + 3 * i] << 32) | o[1 + 3 * i], o[3 + 3 * i]);
    hits += o[0];
    if (mode == 1) {
      std::vector<uint32_t> d(64 * 12 * 5);
      CK(cudaMemcpy(d.data(), dDbg, d.size() * 4, cudaMemcpyDeviceToHost));
      for (int i = 0; i < 64; i++) for (int c = 0; c < 12; c++) { printf("RDBG %llu %d", start + i, c); for (int w = 0; w < 5; w++) printf(" %08x", d[(i * 12 + c) * 5 + w]); printf("\n"); }
      break;
    }
    done += n;
    double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    fprintf(stderr, "%llu subsets, %.1f s, %.2f M subsets/s, %.2f M puzzle keys/s, %llu hits\n", done, sec, done / sec / 1e6, done * h.nc * 3 / sec / 1e6, hits);
    fflush(stdout);
  }
  return 0;
}
