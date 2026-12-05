#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#include <vector>
#include <chrono>

#define CK(x) do { cudaError_t e = (x); if (e != cudaSuccess) { fprintf(stderr, "cuda %s at %d\n", cudaGetErrorString(e), __LINE__); exit(1); } } while (0)

#include "qsb_common.cuh"

__constant__ uint32_t cPrm[48];

__global__ void pin(const uint32_t* __restrict__ tbl, uint32_t nlo0, uint32_t nhi, uint32_t count, int mode, uint32_t* outb, uint32_t* dbg) {
  uint32_t idx = blockIdx.x * blockDim.x + threadIdx.x;
  if (idx >= count) return;
  uint32_t nlo = nlo0 + idx;
  uint32_t tail[32];
  for (int i = 0; i < 32; i++) tail[i] = cPrm[8 + i];
  uint32_t off = cPrm[41], nblk = cPrm[40];
  for (int k = 0; k < 8; k++) {
    uint32_t v = k < 4 ? (nlo >> (8 * k)) & 255u : (nhi >> (8 * (k - 4))) & 255u;
    uint32_t p = off + k, sh = 24 - 8 * (p & 3);
    tail[p >> 2] = (tail[p >> 2] & ~(255u << sh)) | (v << sh);
  }
  uint32_t st[8];
  for (int i = 0; i < 8; i++) st[i] = cPrm[i];
  for (uint32_t b = 0; b < nblk; b++) shaBlock(st, tail + 16 * b);
  uint32_t blk2[16] = {0};
  for (int i = 0; i < 8; i++) blk2[i] = st[i];
  blk2[8] = 0x80000000u; blk2[15] = 256u;
  uint32_t z[8] = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
  shaBlock(z, blk2);
  uint32_t nc = cPrm[45];
  uint32_t hs[4][5];
  puzzleHashes(z, tbl, nc, hs);
  for (uint32_t c = 0; c < nc; c++) {
    const uint32_t* h = hs[c];
    if (mode == 1 && idx < 64) for (int k = 0; k < 5; k++) dbg[(idx * 4 + c) * 5 + k] = h[k];
    bool hit = mode == 2 ? ((hb(h, 0) & 0xf0u) == 0x30u) : isDer(h);
    if (hit) {
      uint32_t slot = atomicAdd(&outb[0], 1u);
      if (slot < 4096) { outb[1 + 2 * slot] = nlo; outb[2 + 2 * slot] = c; }
    }
  }
}

int main(int argc, char** argv) {
  if (argc < 6) { fprintf(stderr, "usage: qsb_pin <job.bin> <nhi> <start> <count> <mode: 0 search, 1 debug, 2 easy> [device]\n"); return 2; }
  FILE* f = fopen(argv[1], "rb"); if (!f) { perror("job"); return 2; }
  std::vector<uint32_t> job(48 + 16448);
  if (fread(job.data(), 4, job.size(), f) != job.size()) { fprintf(stderr, "short job file\n"); return 2; }
  fclose(f);
  uint32_t nhi = strtoul(argv[2], 0, 10), start = strtoul(argv[3], 0, 10);
  uint64_t count = strtoull(argv[4], 0, 10);
  int mode = atoi(argv[5]);
  if (argc > 6) CK(cudaSetDevice(atoi(argv[6])));
  CK(cudaMemcpyToSymbol(cPrm, job.data(), 48 * 4));
  uint32_t *dTbl, *dOut, *dDbg;
  CK(cudaMalloc(&dTbl, 16448 * 4)); CK(cudaMemcpy(dTbl, job.data() + 48, 16448 * 4, cudaMemcpyHostToDevice));
  CK(cudaMalloc(&dOut, (1 + 2 * 4096) * 4)); CK(cudaMalloc(&dDbg, 64 * 4 * 5 * 4));
  const uint32_t chunk = 1u << 24;
  auto t0 = std::chrono::steady_clock::now();
  uint64_t done = 0, hits = 0;
  while (done < count) {
    uint32_t n = (uint32_t)((count - done) < chunk ? (count - done) : chunk);
    CK(cudaMemset(dOut, 0, 4));
    pin<<<(n + 255) / 256, 256>>>(dTbl, start + (uint32_t)done, nhi, n, mode, dOut, dDbg);
    CK(cudaDeviceSynchronize());
    std::vector<uint32_t> o(1 + 2 * 4096);
    CK(cudaMemcpy(o.data(), dOut, o.size() * 4, cudaMemcpyDeviceToHost));
    uint32_t k = o[0] < 4096 ? o[0] : 4096;
    for (uint32_t i = 0; i < k; i++) printf("HIT %u %u %u\n", nhi, o[1 + 2 * i], o[2 + 2 * i]);
    hits += o[0];
    if (mode == 1) {
      std::vector<uint32_t> d(64 * 4 * 5);
      CK(cudaMemcpy(d.data(), dDbg, d.size() * 4, cudaMemcpyDeviceToHost));
      for (int i = 0; i < 64; i++) for (int c = 0; c < 4; c++) { printf("DBG %u %d", start + i, c); for (int w = 0; w < 5; w++) printf(" %08x", d[(i * 4 + c) * 5 + w]); printf("\n"); }
      break;
    }
    done += n;
    double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    fprintf(stderr, "%llu tries, %.1f s, %.1f M tries/s, %.1f M keys/s, %llu hits\n", (unsigned long long)done, sec, done / sec / 1e6, done * job[45] / sec / 1e6, (unsigned long long)hits);
    fflush(stdout);
  }
  return 0;
}
