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

struct Feeder {
  uint32_t st[8], w[16], n;
  __device__ void init(const uint32_t* mid) { for (int i = 0; i < 8; i++) st[i] = mid[i]; for (int i = 0; i < 16; i++) w[i] = 0; n = 0; }
  __device__ __forceinline__ void put(uint32_t b) {
    w[n >> 2] |= b << (24 - 8 * (n & 3));
    if (++n == 64) { shaBlock(st, w); for (int i = 0; i < 16; i++) w[i] = 0; n = 0; }
  }
};

__global__ void qsbRound(const uint32_t* __restrict__ tbl, const uint8_t* __restrict__ head, const uint8_t* __restrict__ chunks, const uint8_t* __restrict__ rest,
                      unsigned long long base, uint32_t count, int mode, uint32_t* outb, uint32_t* dbg) {
  uint32_t idx = blockIdx.x * blockDim.x + threadIdx.x;
  if (idx >= count) return;
  unsigned long long rank = base + idx;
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
  Feeder f; f.init(cH.mid);
  for (uint32_t i = 0; i < cH.headLen; i++) f.put(head[i]);
  for (uint32_t pos = 0; pos < cH.n; pos++) {
    if (mask[pos >> 5] & (1u << (pos & 31))) continue;
    for (int b = 0; b < 10; b++) f.put(chunks[pos * 10 + b]);
  }
  for (uint32_t i = 0; i < cH.restLen; i++) f.put(rest[i]);
  f.put(0x80);
  while (f.n != 56) f.put(0);
  unsigned long long bits = (unsigned long long)cH.total * 8ull;
  for (int i = 7; i >= 0; i--) f.put((uint32_t)((bits >> (8 * i)) & 255ull));
  uint32_t blk2[16] = {0};
  for (int i = 0; i < 8; i++) blk2[i] = f.st[i];
  blk2[8] = 0x80000000u; blk2[15] = 256u;
  uint32_t z[8] = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
  shaBlock(z, blk2);
  uint32_t hs[4][5];
  puzzleHashes(z, tbl, cH.nc, hs);
  for (uint32_t c = 0; c < cH.nc; c++) {
    const uint32_t* h = hs[c];
    if (mode == 1 && idx < 64) for (int k = 0; k < 5; k++) dbg[(idx * 4 + c) * 5 + k] = h[k];
    bool hit = mode == 2 ? ((hb(h, 0) & 0xf0u) == 0x30u) : isDer(h);
    if (hit) {
      uint32_t slot = atomicAdd(&outb[0], 1u);
      if (slot < 4096) { outb[1 + 3 * slot] = (uint32_t)rank; outb[2 + 3 * slot] = (uint32_t)(rank >> 32); outb[3 + 3 * slot] = c; }
    }
  }
}

int main(int argc, char** argv) {
  if (argc < 5) { fprintf(stderr, "usage: qsb_round <round.bin> <start rank> <count> <mode: 0 search, 1 debug, 2 easy> [device]\n"); return 2; }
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
  CK(cudaMemcpyToSymbol(cH, &h, sizeof h));
  CK(cudaMemcpyToSymbol(cBin, bin, sizeof bin));
  uint32_t *dTbl, *dOut, *dDbg; uint8_t *dHead, *dChunks, *dRest;
  CK(cudaMalloc(&dTbl, tbl.size() * 4)); CK(cudaMemcpy(dTbl, tbl.data(), tbl.size() * 4, cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dHead, head.size() + 1)); CK(cudaMemcpy(dHead, head.data(), head.size(), cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dChunks, chunks.size())); CK(cudaMemcpy(dChunks, chunks.data(), chunks.size(), cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dRest, rest.size() + 1)); CK(cudaMemcpy(dRest, rest.data(), rest.size(), cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dOut, (1 + 3 * 4096) * 4)); CK(cudaMalloc(&dDbg, 64 * 4 * 5 * 4));
  const uint32_t chunk = 1u << 22;
  auto t0 = std::chrono::steady_clock::now();
  unsigned long long done = 0, hits = 0;
  while (done < count) {
    uint32_t n = (uint32_t)((count - done) < chunk ? (count - done) : chunk);
    CK(cudaMemset(dOut, 0, 4));
    qsbRound<<<(n + 127) / 128, 128>>>(dTbl, dHead, dChunks, dRest, start + done, n, mode, dOut, dDbg);
    CK(cudaDeviceSynchronize());
    std::vector<uint32_t> o(1 + 3 * 4096);
    CK(cudaMemcpy(o.data(), dOut, o.size() * 4, cudaMemcpyDeviceToHost));
    uint32_t k = o[0] < 4096 ? o[0] : 4096;
    for (uint32_t i = 0; i < k; i++) printf("RHIT %llu %u\n", ((unsigned long long)o[2 + 3 * i] << 32) | o[1 + 3 * i], o[3 + 3 * i]);
    hits += o[0];
    if (mode == 1) {
      std::vector<uint32_t> d(64 * 4 * 5);
      CK(cudaMemcpy(d.data(), dDbg, d.size() * 4, cudaMemcpyDeviceToHost));
      for (int i = 0; i < 64; i++) for (int c = 0; c < 4; c++) { printf("RDBG %llu %d", start + i, c); for (int w = 0; w < 5; w++) printf(" %08x", d[(i * 4 + c) * 5 + w]); printf("\n"); }
      break;
    }
    done += n;
    double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    fprintf(stderr, "%llu subsets, %.1f s, %.2f M subsets/s, %.2f M keys/s, %llu hits\n", done, sec, done / sec / 1e6, done * h.nc / sec / 1e6, hits);
    fflush(stdout);
  }
  return 0;
}
