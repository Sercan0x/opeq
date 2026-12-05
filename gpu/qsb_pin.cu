#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <cstring>
#include <vector>
#include <chrono>

#define CK(x) do { cudaError_t e = (x); if (e != cudaSuccess) { fprintf(stderr, "cuda %s at %d\n", cudaGetErrorString(e), __LINE__); exit(1); } } while (0)

typedef uint32_t F[8];

__constant__ uint32_t cPrm[48];
__constant__ uint32_t cPP[8] = { 0xFFFFFC2Fu, 0xFFFFFFFEu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu };

__device__ __forceinline__ bool geqP(const uint32_t* a) {
  for (int i = 7; i >= 0; i--) { if (a[i] > cPP[i]) return true; if (a[i] < cPP[i]) return false; }
  return true;
}
__device__ __forceinline__ void subP(uint32_t* a) {
  uint64_t br = 0;
  for (int i = 0; i < 8; i++) { uint64_t d = (uint64_t)a[i] - cPP[i] - br; a[i] = (uint32_t)d; br = (d >> 63) & 1; }
}
__device__ __forceinline__ void addC(uint32_t* a) {
  uint64_t s = (uint64_t)a[0] + 0x3D1u; a[0] = (uint32_t)s;
  s = (uint64_t)a[1] + 1u + (s >> 32); a[1] = (uint32_t)s;
  for (int i = 2; i < 8; i++) { s = (uint64_t)a[i] + (s >> 32); a[i] = (uint32_t)s; }
}
__device__ void fadd(uint32_t* r, const uint32_t* a, const uint32_t* b) {
  uint64_t s = 0;
  for (int i = 0; i < 8; i++) { s = (uint64_t)a[i] + b[i] + (s >> 32); r[i] = (uint32_t)s; }
  if (s >> 32) addC(r);
  if (geqP(r)) subP(r);
}
__device__ void fsub(uint32_t* r, const uint32_t* a, const uint32_t* b) {
  uint64_t br = 0;
  for (int i = 0; i < 8; i++) { uint64_t d = (uint64_t)a[i] - b[i] - br; r[i] = (uint32_t)d; br = (d >> 63) & 1; }
  if (br) { uint64_t s = 0; for (int i = 0; i < 8; i++) { s = (uint64_t)r[i] + cPP[i] + (s >> 32); r[i] = (uint32_t)s; } }
}
__device__ void fmul(uint32_t* r, const uint32_t* a, const uint32_t* b) {
  uint32_t t[16];
  uint64_t acc = 0; uint32_t over = 0;
  for (int k = 0; k < 15; k++) {
    int lo = k > 7 ? k - 7 : 0, hi = k > 7 ? 7 : k;
    for (int i = lo; i <= hi; i++) {
      uint64_t p = (uint64_t)a[i] * b[k - i];
      uint64_t prev = acc; acc += p; if (acc < prev) over++;
    }
    t[k] = (uint32_t)acc;
    acc = (acc >> 32) | ((uint64_t)over << 32); over = 0;
  }
  t[15] = (uint32_t)acc;
  uint64_t c = 0;
  for (int i = 0; i < 8; i++) {
    uint64_t v = (uint64_t)t[i] + (uint64_t)t[8 + i] * 977u + c;
    r[i] = (uint32_t)v; c = v >> 32;
  }
  uint64_t c2 = 0;
  for (int i = 1; i < 8; i++) { uint64_t v = (uint64_t)r[i] + t[7 + i] + c2; r[i] = (uint32_t)v; c2 = v >> 32; }
  uint64_t top = c + c2 + t[15];
  uint64_t v = (uint64_t)r[0] + top * 977u; r[0] = (uint32_t)v;
  uint64_t carry = v >> 32;
  v = (uint64_t)r[1] + top + carry; r[1] = (uint32_t)v; carry = v >> 32;
  for (int i = 2; i < 8; i++) { v = (uint64_t)r[i] + carry; r[i] = (uint32_t)v; carry = v >> 32; }
  if (carry) addC(r);
  if (geqP(r)) subP(r);
  if (geqP(r)) subP(r);
}
__device__ __forceinline__ void fsqr(uint32_t* r, const uint32_t* a) { fmul(r, a, a); }
__device__ void fsqrn(uint32_t* r, const uint32_t* a, int n) { uint32_t t[8]; memcpy(t, a, 32); for (int i = 0; i < n; i++) fmul(t, t, t); memcpy(r, t, 32); }
__device__ void finv(uint32_t* r, const uint32_t* a) {
  uint32_t x2[8], x3[8], x6[8], x9[8], x11[8], x22[8], x44[8], x88[8], x176[8], x220[8], x223[8], t[8];
  fsqr(t, a); fmul(x2, t, a);
  fsqr(t, x2); fmul(x3, t, a);
  fsqrn(t, x3, 3); fmul(x6, t, x3);
  fsqrn(t, x6, 3); fmul(x9, t, x3);
  fsqrn(t, x9, 2); fmul(x11, t, x2);
  fsqrn(t, x11, 11); fmul(x22, t, x11);
  fsqrn(t, x22, 22); fmul(x44, t, x22);
  fsqrn(t, x44, 44); fmul(x88, t, x44);
  fsqrn(t, x88, 88); fmul(x176, t, x88);
  fsqrn(t, x176, 44); fmul(x220, t, x44);
  fsqrn(t, x220, 3); fmul(x223, t, x3);
  fsqrn(t, x223, 23); fmul(t, t, x22);
  fsqrn(t, t, 5); fmul(t, t, a);
  fsqrn(t, t, 3); fmul(t, t, x2);
  fsqrn(t, t, 2); fmul(r, t, a);
}

struct J { uint32_t x[8], y[8], z[8]; };

__device__ void madd(J& p, const uint32_t* qx, const uint32_t* qy) {
  uint32_t z1z1[8], u2[8], s2[8], h[8], hh[8], i4[8], jj[8], rr[8], vv[8], t[8], t2[8];
  fsqr(z1z1, p.z);
  fmul(u2, qx, z1z1);
  fmul(t, p.z, z1z1); fmul(s2, qy, t);
  fsub(h, u2, p.x);
  fsqr(hh, h);
  fadd(t, hh, hh); fadd(i4, t, t);
  fmul(jj, h, i4);
  fsub(t, s2, p.y); fadd(rr, t, t);
  fmul(vv, p.x, i4);
  uint32_t x3[8], y3[8], z3[8];
  fsqr(t, rr); fsub(t, t, jj); fadd(t2, vv, vv); fsub(x3, t, t2);
  fsub(t, vv, x3); fmul(t, rr, t); fmul(t2, p.y, jj); fadd(t2, t2, t2); fsub(y3, t, t2);
  fadd(t, p.z, h); fsqr(t, t); fsub(t, t, z1z1); fsub(z3, t, hh);
  memcpy(p.x, x3, 32); memcpy(p.y, y3, 32); memcpy(p.z, z3, 32);
}

__constant__ uint32_t SK[64] = {
  0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
  0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
  0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
  0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
  0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
  0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
  0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
  0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u };

__device__ __forceinline__ uint32_t rotr(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }
__device__ void shaBlock(uint32_t* st, const uint32_t* blk) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = blk[i];
  for (int i = 16; i < 64; i++) {
    uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
    uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
    w[i] = w[i - 16] + s0 + w[i - 7] + s1;
  }
  uint32_t a = st[0], b = st[1], c = st[2], d = st[3], e = st[4], f = st[5], g = st[6], h = st[7];
  for (int i = 0; i < 64; i++) {
    uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    uint32_t t1 = h + S1 + ((e & f) ^ (~e & g)) + SK[i] + w[i];
    uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    uint32_t t2 = S0 + ((a & b) ^ (a & c) ^ (b & c));
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  st[0] += a; st[1] += b; st[2] += c; st[3] += d; st[4] += e; st[5] += f; st[6] += g; st[7] += h;
}

__constant__ uint8_t RL[80] = {0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,7,4,13,1,10,6,15,3,12,0,9,5,2,14,11,8,3,10,14,4,9,15,8,1,2,7,0,6,13,11,5,12,1,9,11,10,0,8,12,4,13,3,7,15,14,5,6,2,4,0,5,9,7,12,2,10,14,1,3,8,11,6,15,13};
__constant__ uint8_t RR[80] = {5,14,7,0,9,2,11,4,13,6,15,8,1,10,3,12,6,11,3,7,0,13,5,10,14,15,8,12,4,9,1,2,15,5,1,3,7,14,6,9,11,8,12,2,10,0,4,13,8,6,4,1,3,11,15,0,5,12,2,13,9,7,10,14,12,15,10,4,1,5,8,7,6,2,13,14,0,3,9,11};
__constant__ uint8_t SL[80] = {11,14,15,12,5,8,7,9,11,13,14,15,6,7,9,8,7,6,8,13,11,9,7,15,7,12,15,9,11,7,13,12,11,13,6,7,14,9,13,15,14,8,13,6,5,12,7,5,11,12,14,15,14,15,9,8,9,14,5,6,8,6,5,12,9,15,5,11,6,8,13,12,5,12,13,14,11,8,5,6};
__constant__ uint8_t SR[80] = {8,9,9,11,13,15,15,5,7,7,8,11,14,14,12,6,9,13,15,7,12,8,9,11,7,7,12,7,6,15,13,11,9,7,15,11,8,6,6,14,12,13,5,14,13,13,7,5,15,5,8,11,14,14,6,14,6,9,12,9,12,5,15,8,8,5,12,9,12,5,14,6,8,13,6,5,15,13,11,11};
__constant__ uint32_t KL[5] = {0x00000000u, 0x5a827999u, 0x6ed9eba1u, 0x8f1bbcdcu, 0xa953fd4eu};
__constant__ uint32_t KR[5] = {0x50a28be6u, 0x5c4dd124u, 0x6d703ef3u, 0x7a6d76e9u, 0x00000000u};
__device__ __forceinline__ uint32_t rol(uint32_t x, int n) { return (x << n) | (x >> (32 - n)); }
__device__ __forceinline__ uint32_t rf(int j, uint32_t x, uint32_t y, uint32_t z) {
  if (j < 16) return x ^ y ^ z;
  if (j < 32) return (x & y) | (~x & z);
  if (j < 48) return (x | ~y) ^ z;
  if (j < 64) return (x & z) | (y & ~z);
  return x ^ (y | ~z);
}
__device__ void ripemd(uint32_t* out, const uint32_t* X) {
  uint32_t al = 0x67452301u, bl = 0xefcdab89u, cl = 0x98badcfeu, dl = 0x10325476u, el = 0xc3d2e1f0u;
  uint32_t ar = al, br = bl, cr = cl, dr = dl, er = el;
  for (int j = 0; j < 80; j++) {
    int q = j / 16;
    uint32_t t = rol(al + rf(j, bl, cl, dl) + X[RL[j]] + KL[q], SL[j]) + el;
    al = el; el = dl; dl = rol(cl, 10); cl = bl; bl = t;
    t = rol(ar + rf(79 - j, br, cr, dr) + X[RR[j]] + KR[q], SR[j]) + er;
    ar = er; er = dr; dr = rol(cr, 10); cr = br; br = t;
  }
  out[0] = 0xefcdab89u + cl + dr; out[1] = 0x98badcfeu + dl + er; out[2] = 0x10325476u + el + ar; out[3] = 0xc3d2e1f0u + al + br; out[4] = 0x67452301u + bl + cr;
}

__device__ __forceinline__ uint32_t hb(const uint32_t* h, int k) { return (h[k >> 2] >> (8 * (k & 3))) & 255u; }
__device__ bool isDer(const uint32_t* h) {
  if (hb(h, 0) != 0x30u || hb(h, 1) != 17u || hb(h, 2) != 2u) return false;
  uint32_t lenR = hb(h, 3);
  if (lenR == 0 || 5 + lenR >= 20) return false;
  uint32_t lenS = hb(h, 5 + lenR);
  if (lenR + lenS + 7 != 20) return false;
  if (hb(h, 4 + lenR) != 2u || lenS == 0) return false;
  if (hb(h, 4) & 0x80u) return false;
  if (lenR > 1 && hb(h, 4) == 0 && !(hb(h, 5) & 0x80u)) return false;
  if (hb(h, 6 + lenR) & 0x80u) return false;
  if (lenS > 1 && hb(h, 6 + lenR) == 0 && !(hb(h, 7 + lenR) & 0x80u)) return false;
  return true;
}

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
  J acc; bool started = false;
  for (int j = 0; j < 64; j++) {
    uint32_t limb = z[7 - (j >> 3)];
    uint32_t d = (limb >> (4 * (j & 7))) & 15u;
    if (!d) continue;
    const uint32_t* q = tbl + (j * 16 + d) * 16;
    if (!started) { memcpy(acc.x, q, 32); memcpy(acc.y, q + 8, 32); memset(acc.z, 0, 32); acc.z[0] = 1; started = true; }
    else madd(acc, q, q + 8);
  }
  uint32_t nc = cPrm[45];
  J pts[4];
  for (uint32_t c = 0; c < 4; c++) {
    pts[c] = acc;
    if (c < nc) madd(pts[c], tbl + 16384 + c * 16, tbl + 16384 + c * 16 + 8);
    else { memset(pts[c].z, 0, 32); pts[c].z[0] = 1; }
  }
  uint32_t pre[4][8];
  memcpy(pre[0], pts[0].z, 32);
  for (int c = 1; c < 4; c++) fmul(pre[c], pre[c - 1], pts[c].z);
  uint32_t inv[8]; finv(inv, pre[3]);
  uint32_t zi[4][8];
  for (int c = 3; c >= 1; c--) { fmul(zi[c], inv, pre[c - 1]); fmul(inv, inv, pts[c].z); }
  memcpy(zi[0], inv, 32);
  for (uint32_t c = 0; c < nc; c++) {
    uint32_t zi2[8], zi3[8], x[8], y[8];
    fsqr(zi2, zi[c]); fmul(zi3, zi2, zi[c]);
    fmul(x, pts[c].x, zi2); fmul(y, pts[c].y, zi3);
    uint8_t bytes[64] = {0};
    bytes[0] = 2 + (y[0] & 1);
    for (int k = 0; k < 32; k++) bytes[1 + k] = (x[7 - k / 4] >> (24 - 8 * (k % 4))) & 255u;
    bytes[33] = 0x80;
    uint32_t X[16];
    for (int w = 0; w < 16; w++) X[w] = bytes[4 * w] | (bytes[4 * w + 1] << 8) | (bytes[4 * w + 2] << 16) | ((uint32_t)bytes[4 * w + 3] << 24);
    X[14] = 264; X[15] = 0;
    uint32_t h[5]; ripemd(h, X);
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
