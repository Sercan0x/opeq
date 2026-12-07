#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#include <vector>
#include <string>
#include <chrono>
#include <algorithm>

#define CK(x) do { cudaError_t e = (x); if (e != cudaSuccess) { fprintf(stderr, "cuda %s at %d\n", cudaGetErrorString(e), __LINE__); exit(1); } } while (0)

#include "qsb_common.cuh"

struct W8 { uint32_t w[8]; };

__constant__ uint32_t cMid[2][8];
__constant__ uint32_t cTail[2][32];
__constant__ uint32_t cBlocks[2];
__constant__ uint32_t cLockAt[2];
__constant__ W8 cCand[512];
__constant__ uint32_t cNcand;
__constant__ W8 cLo, cHi;

__host__ __device__ inline int cmp8(const uint32_t* a, const uint32_t* b) { for (int i = 0; i < 8; i++) { if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1; } return 0; }
__host__ __device__ inline uint32_t sub8(uint32_t* r, const uint32_t* a, const uint32_t* b) { uint64_t br = 0; for (int i = 7; i >= 0; i--) { uint64_t x = (uint64_t)a[i] - b[i] - br; r[i] = (uint32_t)x; br = (x >> 63) & 1; } return (uint32_t)br; }
__host__ __device__ inline uint32_t add8(uint32_t* r, const uint32_t* a, const uint32_t* b) { uint64_t c = 0; for (int i = 7; i >= 0; i--) { c += (uint64_t)a[i] + b[i]; r[i] = (uint32_t)c; c >>= 32; } return (uint32_t)c; }

__host__ __device__ inline void qconst(uint32_t* q) {
  const uint32_t Q[8] = {0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFEu, 0xBAAEDCE6u, 0xAF48A03Bu, 0xBFD25E8Cu, 0xD0364141u};
  for (int i = 0; i < 8; i++) q[i] = Q[i];
}
__host__ __device__ inline void modq8(uint32_t* a) { uint32_t q[8]; qconst(q); if (cmp8(a, q) >= 0) sub8(a, a, q); }
__host__ __device__ inline void subq8(uint32_t* r, const uint32_t* a, const uint32_t* b) { uint32_t q[8]; qconst(q); if (sub8(r, a, b)) add8(r, r, q); }
__host__ __device__ inline void addq8(uint32_t* r, const uint32_t* a, const uint32_t* b) { uint32_t q[8]; qconst(q); uint32_t c = add8(r, a, b); if (c || cmp8(r, q) >= 0) sub8(r, r, q); }
__host__ __device__ inline void cdist8(uint32_t* u, const uint32_t* d, const uint32_t* c) {
  uint32_t q[8], half[8]; qconst(q);
  for (int i = 0; i < 8; i++) half[i] = (q[i] >> 1) | (i > 0 ? q[i - 1] << 31 : 0);
  subq8(u, d, c);
  if (cmp8(u, half) > 0) sub8(u, q, u);
}

__host__ __device__ inline bool predicate8(const uint32_t* z0, const uint32_t* z1, const W8* cand, uint32_t n, const uint32_t* lo, const uint32_t* hi) {
  uint32_t t[8], d[8], u[8];
  subq8(t, z0, z1); addq8(d, t, t);
  uint32_t a = 0, b = n;
  while (a < b) { uint32_t m = (a + b) >> 1; if (cmp8(cand[m].w, d) <= 0) a = m + 1; else b = m; }
  for (uint32_t k = 0; k < n; k++) {
    cdist8(u, d, cand[(a + 2 * n - 1 - k) % n].w);
    if (cmp8(u, hi) >= 0) break;
    if (cmp8(u, lo) >= 0) return true;
  }
  for (uint32_t k = 0; k < n; k++) {
    cdist8(u, d, cand[(a + k) % n].w);
    if (cmp8(u, hi) >= 0) break;
    if (cmp8(u, lo) >= 0) return true;
  }
  return false;
}

__device__ void digestAt(int k, uint32_t lt, uint32_t* z) {
  uint32_t st[8], blk[16];
  for (int i = 0; i < 8; i++) st[i] = cMid[k][i];
  uint32_t at = cLockAt[k];
  for (uint32_t b = 0; b < cBlocks[k]; b++) {
    for (int i = 0; i < 16; i++) blk[i] = cTail[k][16 * b + i];
    for (int j = 0; j < 4; j++) {
      uint32_t p = at + j;
      if (p >= 64 * b && p < 64 * b + 64) {
        uint32_t q = p - 64 * b, sh = 24 - 8 * (q & 3);
        blk[q >> 2] = (blk[q >> 2] & ~(255u << sh)) | (((lt >> (8 * j)) & 255u) << sh);
      }
    }
    shaBlock(st, blk);
  }
  uint32_t b2[16] = {0};
  for (int i = 0; i < 8; i++) b2[i] = st[i];
  b2[8] = 0x80000000u; b2[15] = 256u;
  uint32_t o[8] = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
  shaBlock(o, b2);
  for (int i = 0; i < 8; i++) z[i] = o[i];
  modq8(z);
}

__global__ void search(uint32_t base, uint32_t count, uint32_t* out, uint32_t* dbg, int mode) {
  uint32_t i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i >= count) return;
  uint32_t lt = 500000000u + base + i;
  uint32_t z0[8], z1[8];
  digestAt(0, lt, z1);
  digestAt(1, lt, z0);
  if (mode == 1 && i < 16) { for (int k = 0; k < 8; k++) { dbg[i * 16 + k] = z1[k]; dbg[i * 16 + 8 + k] = z0[k]; } }
  if (predicate8(z0, z1, cCand, cNcand, cLo.w, cHi.w)) {
    uint32_t s = atomicAdd(&out[0], 1u);
    if (s < 4096) out[1 + s] = base + i;
  }
}

typedef struct { uint32_t s[8]; uint8_t buf[64]; uint32_t n; uint64_t total; } HCtx;
static const uint32_t HK[64] = {
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
#define HR(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
static void hcompress(uint32_t* s, const uint8_t* p) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[4 * i] << 24 | (uint32_t)p[4 * i + 1] << 16 | (uint32_t)p[4 * i + 2] << 8 | p[4 * i + 3];
  for (int i = 16; i < 64; i++) w[i] = w[i - 16] + (HR(w[i - 15], 7) ^ HR(w[i - 15], 18) ^ (w[i - 15] >> 3)) + w[i - 7] + (HR(w[i - 2], 17) ^ HR(w[i - 2], 19) ^ (w[i - 2] >> 10));
  uint32_t a = s[0], b = s[1], c = s[2], d = s[3], e = s[4], f = s[5], g = s[6], h = s[7];
  for (int i = 0; i < 64; i++) {
    uint32_t t1 = h + (HR(e, 6) ^ HR(e, 11) ^ HR(e, 25)) + ((e & f) ^ (~e & g)) + HK[i] + w[i];
    uint32_t t2 = (HR(a, 2) ^ HR(a, 13) ^ HR(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  s[0] += a; s[1] += b; s[2] += c; s[3] += d; s[4] += e; s[5] += f; s[6] += g; s[7] += h;
}
static const uint32_t HIV[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
static void hinit(HCtx* c) { memcpy(c->s, HIV, 32); c->n = 0; c->total = 0; }
static void hupdate(HCtx* c, const uint8_t* p, size_t len) {
  c->total += len;
  if (c->n) { size_t k = 64 - c->n; if (k > len) k = len; memcpy(c->buf + c->n, p, k); c->n += k; p += k; len -= k; if (c->n == 64) { hcompress(c->s, c->buf); c->n = 0; } }
  while (len >= 64) { hcompress(c->s, p); p += 64; len -= 64; }
  if (len) { memcpy(c->buf, p, len); c->n = len; }
}
static void hfinal(HCtx* c, uint8_t* out) {
  uint64_t bits = c->total * 8; uint8_t pad = 0x80, z = 0; hupdate(c, &pad, 1);
  while (c->n != 56) hupdate(c, &z, 1);
  uint8_t L[8]; for (int i = 0; i < 8; i++) L[i] = bits >> (56 - 8 * i);
  hupdate(c, L, 8);
  for (int i = 0; i < 8; i++) { out[4 * i] = c->s[i] >> 24; out[4 * i + 1] = c->s[i] >> 16; out[4 * i + 2] = c->s[i] >> 8; out[4 * i + 3] = c->s[i]; }
}
static void hdigest(const std::vector<uint8_t>& prefix, uint32_t lt, uint32_t* z) {
  HCtx c; hinit(&c); hupdate(&c, prefix.data(), prefix.size());
  uint8_t t[8] = {(uint8_t)lt, (uint8_t)(lt >> 8), (uint8_t)(lt >> 16), (uint8_t)(lt >> 24), 1, 0, 0, 0};
  hupdate(&c, t, 8);
  uint8_t h[32]; hfinal(&c, h);
  HCtx d; hinit(&d); hupdate(&d, h, 32); hfinal(&d, h);
  for (int i = 0; i < 8; i++) z[i] = (uint32_t)h[4 * i] << 24 | (uint32_t)h[4 * i + 1] << 16 | (uint32_t)h[4 * i + 2] << 8 | h[4 * i + 3];
  modq8(z);
}

static std::vector<uint8_t> unhexs(const std::string& h) { std::vector<uint8_t> o(h.size() / 2); for (size_t i = 0; i < o.size(); i++) o[i] = (uint8_t)strtoul(h.substr(2 * i, 2).c_str(), 0, 16); return o; }
static void range8(int b, uint32_t* lo, uint32_t* hi) {
  memset(lo, 0, 32); memset(hi, 0, 32);
  int lb = 8 * b - 9, hb = 8 * b - 1;
  lo[7 - lb / 32] = 1u << (lb % 32); hi[7 - hb / 32] = 1u << (hb % 32);
}

int main(int argc, char** argv) {
  int device = argc > 1 ? atoi(argv[1]) : 0;
  int mode = argc > 2 ? atoi(argv[2]) : 0;
  CK(cudaSetDevice(device));
  std::vector<std::string> f;
  { std::string cur; int ch; while ((ch = getchar()) != EOF) { if (ch == ' ' || ch == '\n') { if (!cur.empty()) f.push_back(cur); cur.clear(); } else cur.push_back((char)ch); } if (!cur.empty()) f.push_back(cur); }
  size_t p = 0;
  if (f.empty() || f[p++] != "V4") { fprintf(stderr, "not a V4 job\n"); return 2; }
  int H = atoi(f[p++].c_str());
  std::vector<int> D(H);
  std::vector<W8> lo(H), hi(H);
  for (int l = 0; l < H; l++) { D[l] = atoi(f[p++].c_str()); range8(D[l] - 28, lo[l].w, hi[l].w); }
  int N = atoi(f[p++].c_str());
  if (2 * N > 512) { fprintf(stderr, "too many scalars\n"); return 2; }
  std::vector<W8> cand;
  uint32_t q[8]; qconst(q);
  for (int i = 0; i < N; i++) {
    std::vector<uint8_t> b = unhexs(f[p++]); W8 s, ns;
    for (int k = 0; k < 8; k++) s.w[k] = (uint32_t)b[4 * k] << 24 | (uint32_t)b[4 * k + 1] << 16 | (uint32_t)b[4 * k + 2] << 8 | b[4 * k + 3];
    sub8(ns.w, q, s.w); cand.push_back(s); cand.push_back(ns);
  }
  std::sort(cand.begin(), cand.end(), [](const W8& a, const W8& b) { return cmp8(a.w, b.w) < 0; });
  std::vector<std::vector<uint8_t>> pre(H + 1);
  for (int k = 0; k <= H; k++) pre[k] = unhexs(f[p++]);
  uint64_t nstart = strtoull(f[p++].c_str(), 0, 10), ncount = strtoull(f[p++].c_str(), 0, 10);
  uint32_t seq0 = argc > 3 ? (uint32_t)strtoul(argv[3], 0, 10) : 0, seqCount = argc > 4 ? (uint32_t)strtoul(argv[4], 0, 10) : 1;
  uint32_t maxHits = argc > 5 ? (uint32_t)strtoul(argv[5], 0, 10) : 16, printed = 0;
  uint32_t baseSeq = 0x80000000u;
  for (int k = 0; k <= H; k++) { size_t at = pre[k].size() - 36; baseSeq = pre[k][at] | pre[k][at + 1] << 8 | pre[k][at + 2] << 16 | (uint32_t)pre[k][at + 3] << 24; }
  uint32_t *dOut, *dDbg; CK(cudaMalloc(&dOut, 4 * 4097)); CK(cudaMalloc(&dDbg, 4 * 16 * 16));
  uint32_t nc = cand.size();
  CK(cudaMemcpyToSymbol(cCand, cand.data(), sizeof(W8) * nc)); CK(cudaMemcpyToSymbol(cNcand, &nc, 4));
  CK(cudaMemcpyToSymbol(cLo, &lo[0], sizeof(W8))); CK(cudaMemcpyToSymbol(cHi, &hi[0], sizeof(W8)));
  auto t0 = std::chrono::steady_clock::now();
  uint64_t total = 0, gpuHits = 0;
  for (uint32_t si = 0; si < seqCount; si++) {
  uint32_t seq = baseSeq + seq0 + si;
  uint8_t sq[4] = {(uint8_t)seq, (uint8_t)(seq >> 8), (uint8_t)(seq >> 16), (uint8_t)(seq >> 24)};
  { HCtx c; hinit(&c); hupdate(&c, sq, 4); uint8_t h[32]; hfinal(&c, h); HCtx d; hinit(&d); hupdate(&d, h, 32); hfinal(&d, h);
    for (int k = 0; k <= H; k++) { memcpy(&pre[k][36], h, 32); memcpy(&pre[k][pre[k].size() - 36], sq, 4); } }
  uint32_t mid[2][8], tail[2][32] = {{0}}, blocks[2], lockAt[2];
  for (int k = 0; k < 2; k++) {
    HCtx c; hinit(&c);
    size_t full = pre[k].size() / 64 * 64;
    hupdate(&c, pre[k].data(), full);
    memcpy(mid[k], c.s, 32);
    std::vector<uint8_t> t(pre[k].begin() + full, pre[k].end());
    lockAt[k] = t.size();
    uint8_t ht[8] = {0, 0, 0, 0, 1, 0, 0, 0};
    t.insert(t.end(), ht, ht + 8);
    uint64_t bits = (uint64_t)(pre[k].size() + 8) * 8;
    t.push_back(0x80);
    while (t.size() % 64 != 56) t.push_back(0);
    for (int i = 7; i >= 0; i--) t.push_back((uint8_t)(bits >> (8 * i)));
    blocks[k] = t.size() / 64;
    if (blocks[k] > 2) { fprintf(stderr, "tail too long\n"); return 2; }
    for (size_t i = 0; i < t.size() / 4; i++) tail[k][i] = (uint32_t)t[4 * i] << 24 | (uint32_t)t[4 * i + 1] << 16 | (uint32_t)t[4 * i + 2] << 8 | t[4 * i + 3];
  }
  CK(cudaMemcpyToSymbol(cMid, mid, sizeof mid)); CK(cudaMemcpyToSymbol(cTail, tail, sizeof tail));
  CK(cudaMemcpyToSymbol(cBlocks, blocks, sizeof blocks)); CK(cudaMemcpyToSymbol(cLockAt, lockAt, sizeof lockAt));
  const uint32_t chunk = 1u << 28;
  uint64_t done = 0;
  while (done < ncount) {
    uint32_t n = (uint32_t)std::min<uint64_t>(chunk, ncount - done);
    uint32_t base = (uint32_t)(nstart + done);
    CK(cudaMemset(dOut, 0, 4));
    search<<<(n + 255) / 256, 256>>>(base, n, dOut, dDbg, mode);
    CK(cudaGetLastError()); CK(cudaDeviceSynchronize());
    std::vector<uint32_t> o(4097);
    CK(cudaMemcpy(o.data(), dOut, 4 * 4097, cudaMemcpyDeviceToHost));
    if (mode == 1) {
      std::vector<uint32_t> d(16 * 16); CK(cudaMemcpy(d.data(), dDbg, 4 * 256, cudaMemcpyDeviceToHost));
      int bad = 0;
      for (int i = 0; i < 16; i++) { uint32_t z1[8], z0[8]; hdigest(pre[0], 500000000u + base + i, z1); hdigest(pre[1], 500000000u + base + i, z0); if (cmp8(z1, &d[i * 16]) || cmp8(z0, &d[i * 16 + 8])) bad++; }
      printf("DEBUG %d of 16 GPU digest pairs differ from the host reference\n", bad);
      return bad ? 1 : 0;
    }
    uint32_t k = std::min<uint32_t>(o[0], 4096); gpuHits += o[0];
    std::sort(o.begin() + 1, o.begin() + 1 + k);
    for (uint32_t i = 0; i < k; i++) {
      uint32_t off = o[1 + i], lt = 500000000u + off;
      std::vector<std::vector<uint32_t>> z(H + 1, std::vector<uint32_t>(8));
      for (int c = 0; c <= H; c++) hdigest(pre[c], lt, z[c].data());
      bool all = true;
      for (int l = 0; l < H && all; l++) all = predicate8(z[l + 1].data(), z[l].data(), cand.data(), nc, lo[l].w, hi[l].w);
      if (all) { printf("HIT4 %u %u\n", seq0 + si, off); fflush(stdout); if (++printed >= maxHits) { printf("DONE\n"); return 0; } }
    }
    done += n;
  }
  total += done;
  double sec = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
  fprintf(stderr, "seq %u done: %.3g nonces, %.1f s, %.1f M nonces/s, %llu position-0 hits\n", seq0 + si, (double)total, sec, total / sec / 1e6, (unsigned long long)gpuHits);
  }
  printf("DONE\n");
  return 0;
}
