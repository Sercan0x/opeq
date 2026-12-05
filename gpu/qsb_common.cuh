#pragma once
#include <cstdint>
#include <cstring>

typedef uint32_t F[8];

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
__device__ __forceinline__ void reduce512(uint32_t* r, const uint32_t* t) {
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
__device__ void fmul(uint32_t* r, const uint32_t* a, const uint32_t* b) {
  uint32_t t[16];
  uint32_t m0 = 0, m1 = 0, m2 = 0;
#pragma unroll
  for (int k = 0; k < 15; k++) {
    const int lo = k > 7 ? k - 7 : 0, hi = k > 7 ? 7 : k;
#pragma unroll
    for (int i = lo; i <= hi; i++)
      asm("mad.lo.cc.u32 %0, %3, %4, %0;\n\tmadc.hi.cc.u32 %1, %3, %4, %1;\n\taddc.u32 %2, %2, 0;" : "+r"(m0), "+r"(m1), "+r"(m2) : "r"(a[i]), "r"(b[k - i]));
    t[k] = m0; m0 = m1; m1 = m2; m2 = 0;
  }
  t[15] = m0;
  reduce512(r, t);
}
__device__ void fsqr(uint32_t* r, const uint32_t* a) {
  uint32_t t[16];
  uint32_t m0 = 0, m1 = 0, m2 = 0;
  t[0] = 0;
#pragma unroll
  for (int k = 1; k < 14; k++) {
    const int lo = k > 7 ? k - 7 : 0;
#pragma unroll
    for (int i = lo; 2 * i < k; i++)
      asm("mad.lo.cc.u32 %0, %3, %4, %0;\n\tmadc.hi.cc.u32 %1, %3, %4, %1;\n\taddc.u32 %2, %2, 0;" : "+r"(m0), "+r"(m1), "+r"(m2) : "r"(a[i]), "r"(a[k - i]));
    t[k] = m0; m0 = m1; m1 = m2; m2 = 0;
  }
  t[14] = m0; t[15] = m1;
#pragma unroll
  for (int k = 15; k > 0; k--) t[k] = (t[k] << 1) | (t[k - 1] >> 31);
  t[0] <<= 1;
  uint64_t c = 0;
#pragma unroll
  for (int i = 0; i < 8; i++) {
    uint64_t p = (uint64_t)a[i] * a[i];
    uint64_t v = (uint64_t)t[2 * i] + (uint32_t)p + c; t[2 * i] = (uint32_t)v; c = v >> 32;
    v = (uint64_t)t[2 * i + 1] + (p >> 32) + c; t[2 * i + 1] = (uint32_t)v; c = v >> 32;
  }
  reduce512(r, t);
}

__device__ void fsqrn(uint32_t* r, const uint32_t* a, int n) { uint32_t t[8]; memcpy(t, a, 32); for (int i = 0; i < n; i++) fsqr(t, t); memcpy(r, t, 32); }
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
__device__ __noinline__ void shaBlock(uint32_t* st, const uint32_t* blk) {
  uint32_t w0 = blk[0], w1 = blk[1], w2 = blk[2], w3 = blk[3], w4 = blk[4], w5 = blk[5], w6 = blk[6], w7 = blk[7], w8 = blk[8], w9 = blk[9], w10 = blk[10], w11 = blk[11], w12 = blk[12], w13 = blk[13], w14 = blk[14], w15 = blk[15];
  uint32_t a = st[0], b = st[1], c = st[2], d = st[3], e = st[4], f = st[5], g = st[6], h = st[7], t1, t2;
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0x428a2f98u + w0;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0x71374491u + w1;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0xb5c0fbcfu + w2;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0xe9b5dba5u + w3;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0x3956c25bu + w4;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0x59f111f1u + w5;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0x923f82a4u + w6;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0xab1c5ed5u + w7;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0xd807aa98u + w8;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0x12835b01u + w9;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0x243185beu + w10;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0x550c7dc3u + w11;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0x72be5d74u + w12;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0x80deb1feu + w13;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0x9bdc06a7u + w14;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0xc19bf174u + w15;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  w0 += (__funnelshift_r(w1, w1, 7) ^ __funnelshift_r(w1, w1, 18) ^ (w1 >> 3)) + w9 + (__funnelshift_r(w14, w14, 17) ^ __funnelshift_r(w14, w14, 19) ^ (w14 >> 10));
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0xe49b69c1u + w0;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  w1 += (__funnelshift_r(w2, w2, 7) ^ __funnelshift_r(w2, w2, 18) ^ (w2 >> 3)) + w10 + (__funnelshift_r(w15, w15, 17) ^ __funnelshift_r(w15, w15, 19) ^ (w15 >> 10));
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0xefbe4786u + w1;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  w2 += (__funnelshift_r(w3, w3, 7) ^ __funnelshift_r(w3, w3, 18) ^ (w3 >> 3)) + w11 + (__funnelshift_r(w0, w0, 17) ^ __funnelshift_r(w0, w0, 19) ^ (w0 >> 10));
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0x0fc19dc6u + w2;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  w3 += (__funnelshift_r(w4, w4, 7) ^ __funnelshift_r(w4, w4, 18) ^ (w4 >> 3)) + w12 + (__funnelshift_r(w1, w1, 17) ^ __funnelshift_r(w1, w1, 19) ^ (w1 >> 10));
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0x240ca1ccu + w3;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  w4 += (__funnelshift_r(w5, w5, 7) ^ __funnelshift_r(w5, w5, 18) ^ (w5 >> 3)) + w13 + (__funnelshift_r(w2, w2, 17) ^ __funnelshift_r(w2, w2, 19) ^ (w2 >> 10));
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0x2de92c6fu + w4;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  w5 += (__funnelshift_r(w6, w6, 7) ^ __funnelshift_r(w6, w6, 18) ^ (w6 >> 3)) + w14 + (__funnelshift_r(w3, w3, 17) ^ __funnelshift_r(w3, w3, 19) ^ (w3 >> 10));
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0x4a7484aau + w5;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  w6 += (__funnelshift_r(w7, w7, 7) ^ __funnelshift_r(w7, w7, 18) ^ (w7 >> 3)) + w15 + (__funnelshift_r(w4, w4, 17) ^ __funnelshift_r(w4, w4, 19) ^ (w4 >> 10));
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0x5cb0a9dcu + w6;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  w7 += (__funnelshift_r(w8, w8, 7) ^ __funnelshift_r(w8, w8, 18) ^ (w8 >> 3)) + w0 + (__funnelshift_r(w5, w5, 17) ^ __funnelshift_r(w5, w5, 19) ^ (w5 >> 10));
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0x76f988dau + w7;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  w8 += (__funnelshift_r(w9, w9, 7) ^ __funnelshift_r(w9, w9, 18) ^ (w9 >> 3)) + w1 + (__funnelshift_r(w6, w6, 17) ^ __funnelshift_r(w6, w6, 19) ^ (w6 >> 10));
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0x983e5152u + w8;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  w9 += (__funnelshift_r(w10, w10, 7) ^ __funnelshift_r(w10, w10, 18) ^ (w10 >> 3)) + w2 + (__funnelshift_r(w7, w7, 17) ^ __funnelshift_r(w7, w7, 19) ^ (w7 >> 10));
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0xa831c66du + w9;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  w10 += (__funnelshift_r(w11, w11, 7) ^ __funnelshift_r(w11, w11, 18) ^ (w11 >> 3)) + w3 + (__funnelshift_r(w8, w8, 17) ^ __funnelshift_r(w8, w8, 19) ^ (w8 >> 10));
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0xb00327c8u + w10;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  w11 += (__funnelshift_r(w12, w12, 7) ^ __funnelshift_r(w12, w12, 18) ^ (w12 >> 3)) + w4 + (__funnelshift_r(w9, w9, 17) ^ __funnelshift_r(w9, w9, 19) ^ (w9 >> 10));
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0xbf597fc7u + w11;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  w12 += (__funnelshift_r(w13, w13, 7) ^ __funnelshift_r(w13, w13, 18) ^ (w13 >> 3)) + w5 + (__funnelshift_r(w10, w10, 17) ^ __funnelshift_r(w10, w10, 19) ^ (w10 >> 10));
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0xc6e00bf3u + w12;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  w13 += (__funnelshift_r(w14, w14, 7) ^ __funnelshift_r(w14, w14, 18) ^ (w14 >> 3)) + w6 + (__funnelshift_r(w11, w11, 17) ^ __funnelshift_r(w11, w11, 19) ^ (w11 >> 10));
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0xd5a79147u + w13;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  w14 += (__funnelshift_r(w15, w15, 7) ^ __funnelshift_r(w15, w15, 18) ^ (w15 >> 3)) + w7 + (__funnelshift_r(w12, w12, 17) ^ __funnelshift_r(w12, w12, 19) ^ (w12 >> 10));
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0x06ca6351u + w14;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  w15 += (__funnelshift_r(w0, w0, 7) ^ __funnelshift_r(w0, w0, 18) ^ (w0 >> 3)) + w8 + (__funnelshift_r(w13, w13, 17) ^ __funnelshift_r(w13, w13, 19) ^ (w13 >> 10));
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0x14292967u + w15;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  w0 += (__funnelshift_r(w1, w1, 7) ^ __funnelshift_r(w1, w1, 18) ^ (w1 >> 3)) + w9 + (__funnelshift_r(w14, w14, 17) ^ __funnelshift_r(w14, w14, 19) ^ (w14 >> 10));
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0x27b70a85u + w0;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  w1 += (__funnelshift_r(w2, w2, 7) ^ __funnelshift_r(w2, w2, 18) ^ (w2 >> 3)) + w10 + (__funnelshift_r(w15, w15, 17) ^ __funnelshift_r(w15, w15, 19) ^ (w15 >> 10));
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0x2e1b2138u + w1;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  w2 += (__funnelshift_r(w3, w3, 7) ^ __funnelshift_r(w3, w3, 18) ^ (w3 >> 3)) + w11 + (__funnelshift_r(w0, w0, 17) ^ __funnelshift_r(w0, w0, 19) ^ (w0 >> 10));
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0x4d2c6dfcu + w2;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  w3 += (__funnelshift_r(w4, w4, 7) ^ __funnelshift_r(w4, w4, 18) ^ (w4 >> 3)) + w12 + (__funnelshift_r(w1, w1, 17) ^ __funnelshift_r(w1, w1, 19) ^ (w1 >> 10));
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0x53380d13u + w3;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  w4 += (__funnelshift_r(w5, w5, 7) ^ __funnelshift_r(w5, w5, 18) ^ (w5 >> 3)) + w13 + (__funnelshift_r(w2, w2, 17) ^ __funnelshift_r(w2, w2, 19) ^ (w2 >> 10));
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0x650a7354u + w4;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  w5 += (__funnelshift_r(w6, w6, 7) ^ __funnelshift_r(w6, w6, 18) ^ (w6 >> 3)) + w14 + (__funnelshift_r(w3, w3, 17) ^ __funnelshift_r(w3, w3, 19) ^ (w3 >> 10));
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0x766a0abbu + w5;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  w6 += (__funnelshift_r(w7, w7, 7) ^ __funnelshift_r(w7, w7, 18) ^ (w7 >> 3)) + w15 + (__funnelshift_r(w4, w4, 17) ^ __funnelshift_r(w4, w4, 19) ^ (w4 >> 10));
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0x81c2c92eu + w6;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  w7 += (__funnelshift_r(w8, w8, 7) ^ __funnelshift_r(w8, w8, 18) ^ (w8 >> 3)) + w0 + (__funnelshift_r(w5, w5, 17) ^ __funnelshift_r(w5, w5, 19) ^ (w5 >> 10));
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0x92722c85u + w7;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  w8 += (__funnelshift_r(w9, w9, 7) ^ __funnelshift_r(w9, w9, 18) ^ (w9 >> 3)) + w1 + (__funnelshift_r(w6, w6, 17) ^ __funnelshift_r(w6, w6, 19) ^ (w6 >> 10));
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0xa2bfe8a1u + w8;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  w9 += (__funnelshift_r(w10, w10, 7) ^ __funnelshift_r(w10, w10, 18) ^ (w10 >> 3)) + w2 + (__funnelshift_r(w7, w7, 17) ^ __funnelshift_r(w7, w7, 19) ^ (w7 >> 10));
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0xa81a664bu + w9;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  w10 += (__funnelshift_r(w11, w11, 7) ^ __funnelshift_r(w11, w11, 18) ^ (w11 >> 3)) + w3 + (__funnelshift_r(w8, w8, 17) ^ __funnelshift_r(w8, w8, 19) ^ (w8 >> 10));
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0xc24b8b70u + w10;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  w11 += (__funnelshift_r(w12, w12, 7) ^ __funnelshift_r(w12, w12, 18) ^ (w12 >> 3)) + w4 + (__funnelshift_r(w9, w9, 17) ^ __funnelshift_r(w9, w9, 19) ^ (w9 >> 10));
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0xc76c51a3u + w11;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  w12 += (__funnelshift_r(w13, w13, 7) ^ __funnelshift_r(w13, w13, 18) ^ (w13 >> 3)) + w5 + (__funnelshift_r(w10, w10, 17) ^ __funnelshift_r(w10, w10, 19) ^ (w10 >> 10));
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0xd192e819u + w12;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  w13 += (__funnelshift_r(w14, w14, 7) ^ __funnelshift_r(w14, w14, 18) ^ (w14 >> 3)) + w6 + (__funnelshift_r(w11, w11, 17) ^ __funnelshift_r(w11, w11, 19) ^ (w11 >> 10));
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0xd6990624u + w13;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  w14 += (__funnelshift_r(w15, w15, 7) ^ __funnelshift_r(w15, w15, 18) ^ (w15 >> 3)) + w7 + (__funnelshift_r(w12, w12, 17) ^ __funnelshift_r(w12, w12, 19) ^ (w12 >> 10));
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0xf40e3585u + w14;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  w15 += (__funnelshift_r(w0, w0, 7) ^ __funnelshift_r(w0, w0, 18) ^ (w0 >> 3)) + w8 + (__funnelshift_r(w13, w13, 17) ^ __funnelshift_r(w13, w13, 19) ^ (w13 >> 10));
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0x106aa070u + w15;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  w0 += (__funnelshift_r(w1, w1, 7) ^ __funnelshift_r(w1, w1, 18) ^ (w1 >> 3)) + w9 + (__funnelshift_r(w14, w14, 17) ^ __funnelshift_r(w14, w14, 19) ^ (w14 >> 10));
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0x19a4c116u + w0;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  w1 += (__funnelshift_r(w2, w2, 7) ^ __funnelshift_r(w2, w2, 18) ^ (w2 >> 3)) + w10 + (__funnelshift_r(w15, w15, 17) ^ __funnelshift_r(w15, w15, 19) ^ (w15 >> 10));
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0x1e376c08u + w1;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  w2 += (__funnelshift_r(w3, w3, 7) ^ __funnelshift_r(w3, w3, 18) ^ (w3 >> 3)) + w11 + (__funnelshift_r(w0, w0, 17) ^ __funnelshift_r(w0, w0, 19) ^ (w0 >> 10));
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0x2748774cu + w2;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  w3 += (__funnelshift_r(w4, w4, 7) ^ __funnelshift_r(w4, w4, 18) ^ (w4 >> 3)) + w12 + (__funnelshift_r(w1, w1, 17) ^ __funnelshift_r(w1, w1, 19) ^ (w1 >> 10));
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0x34b0bcb5u + w3;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  w4 += (__funnelshift_r(w5, w5, 7) ^ __funnelshift_r(w5, w5, 18) ^ (w5 >> 3)) + w13 + (__funnelshift_r(w2, w2, 17) ^ __funnelshift_r(w2, w2, 19) ^ (w2 >> 10));
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0x391c0cb3u + w4;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  w5 += (__funnelshift_r(w6, w6, 7) ^ __funnelshift_r(w6, w6, 18) ^ (w6 >> 3)) + w14 + (__funnelshift_r(w3, w3, 17) ^ __funnelshift_r(w3, w3, 19) ^ (w3 >> 10));
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0x4ed8aa4au + w5;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  w6 += (__funnelshift_r(w7, w7, 7) ^ __funnelshift_r(w7, w7, 18) ^ (w7 >> 3)) + w15 + (__funnelshift_r(w4, w4, 17) ^ __funnelshift_r(w4, w4, 19) ^ (w4 >> 10));
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0x5b9cca4fu + w6;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  w7 += (__funnelshift_r(w8, w8, 7) ^ __funnelshift_r(w8, w8, 18) ^ (w8 >> 3)) + w0 + (__funnelshift_r(w5, w5, 17) ^ __funnelshift_r(w5, w5, 19) ^ (w5 >> 10));
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0x682e6ff3u + w7;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
  w8 += (__funnelshift_r(w9, w9, 7) ^ __funnelshift_r(w9, w9, 18) ^ (w9 >> 3)) + w1 + (__funnelshift_r(w6, w6, 17) ^ __funnelshift_r(w6, w6, 19) ^ (w6 >> 10));
  t1 = h + (__funnelshift_r(e, e, 6) ^ __funnelshift_r(e, e, 11) ^ __funnelshift_r(e, e, 25)) + ((e & f) ^ (~e & g)) + 0x748f82eeu + w8;
  t2 = (__funnelshift_r(a, a, 2) ^ __funnelshift_r(a, a, 13) ^ __funnelshift_r(a, a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
  d += t1; h = t1 + t2;
  w9 += (__funnelshift_r(w10, w10, 7) ^ __funnelshift_r(w10, w10, 18) ^ (w10 >> 3)) + w2 + (__funnelshift_r(w7, w7, 17) ^ __funnelshift_r(w7, w7, 19) ^ (w7 >> 10));
  t1 = g + (__funnelshift_r(d, d, 6) ^ __funnelshift_r(d, d, 11) ^ __funnelshift_r(d, d, 25)) + ((d & e) ^ (~d & f)) + 0x78a5636fu + w9;
  t2 = (__funnelshift_r(h, h, 2) ^ __funnelshift_r(h, h, 13) ^ __funnelshift_r(h, h, 22)) + ((h & a) ^ (h & b) ^ (a & b));
  c += t1; g = t1 + t2;
  w10 += (__funnelshift_r(w11, w11, 7) ^ __funnelshift_r(w11, w11, 18) ^ (w11 >> 3)) + w3 + (__funnelshift_r(w8, w8, 17) ^ __funnelshift_r(w8, w8, 19) ^ (w8 >> 10));
  t1 = f + (__funnelshift_r(c, c, 6) ^ __funnelshift_r(c, c, 11) ^ __funnelshift_r(c, c, 25)) + ((c & d) ^ (~c & e)) + 0x84c87814u + w10;
  t2 = (__funnelshift_r(g, g, 2) ^ __funnelshift_r(g, g, 13) ^ __funnelshift_r(g, g, 22)) + ((g & h) ^ (g & a) ^ (h & a));
  b += t1; f = t1 + t2;
  w11 += (__funnelshift_r(w12, w12, 7) ^ __funnelshift_r(w12, w12, 18) ^ (w12 >> 3)) + w4 + (__funnelshift_r(w9, w9, 17) ^ __funnelshift_r(w9, w9, 19) ^ (w9 >> 10));
  t1 = e + (__funnelshift_r(b, b, 6) ^ __funnelshift_r(b, b, 11) ^ __funnelshift_r(b, b, 25)) + ((b & c) ^ (~b & d)) + 0x8cc70208u + w11;
  t2 = (__funnelshift_r(f, f, 2) ^ __funnelshift_r(f, f, 13) ^ __funnelshift_r(f, f, 22)) + ((f & g) ^ (f & h) ^ (g & h));
  a += t1; e = t1 + t2;
  w12 += (__funnelshift_r(w13, w13, 7) ^ __funnelshift_r(w13, w13, 18) ^ (w13 >> 3)) + w5 + (__funnelshift_r(w10, w10, 17) ^ __funnelshift_r(w10, w10, 19) ^ (w10 >> 10));
  t1 = d + (__funnelshift_r(a, a, 6) ^ __funnelshift_r(a, a, 11) ^ __funnelshift_r(a, a, 25)) + ((a & b) ^ (~a & c)) + 0x90befffau + w12;
  t2 = (__funnelshift_r(e, e, 2) ^ __funnelshift_r(e, e, 13) ^ __funnelshift_r(e, e, 22)) + ((e & f) ^ (e & g) ^ (f & g));
  h += t1; d = t1 + t2;
  w13 += (__funnelshift_r(w14, w14, 7) ^ __funnelshift_r(w14, w14, 18) ^ (w14 >> 3)) + w6 + (__funnelshift_r(w11, w11, 17) ^ __funnelshift_r(w11, w11, 19) ^ (w11 >> 10));
  t1 = c + (__funnelshift_r(h, h, 6) ^ __funnelshift_r(h, h, 11) ^ __funnelshift_r(h, h, 25)) + ((h & a) ^ (~h & b)) + 0xa4506cebu + w13;
  t2 = (__funnelshift_r(d, d, 2) ^ __funnelshift_r(d, d, 13) ^ __funnelshift_r(d, d, 22)) + ((d & e) ^ (d & f) ^ (e & f));
  g += t1; c = t1 + t2;
  w14 += (__funnelshift_r(w15, w15, 7) ^ __funnelshift_r(w15, w15, 18) ^ (w15 >> 3)) + w7 + (__funnelshift_r(w12, w12, 17) ^ __funnelshift_r(w12, w12, 19) ^ (w12 >> 10));
  t1 = b + (__funnelshift_r(g, g, 6) ^ __funnelshift_r(g, g, 11) ^ __funnelshift_r(g, g, 25)) + ((g & h) ^ (~g & a)) + 0xbef9a3f7u + w14;
  t2 = (__funnelshift_r(c, c, 2) ^ __funnelshift_r(c, c, 13) ^ __funnelshift_r(c, c, 22)) + ((c & d) ^ (c & e) ^ (d & e));
  f += t1; b = t1 + t2;
  w15 += (__funnelshift_r(w0, w0, 7) ^ __funnelshift_r(w0, w0, 18) ^ (w0 >> 3)) + w8 + (__funnelshift_r(w13, w13, 17) ^ __funnelshift_r(w13, w13, 19) ^ (w13 >> 10));
  t1 = a + (__funnelshift_r(f, f, 6) ^ __funnelshift_r(f, f, 11) ^ __funnelshift_r(f, f, 25)) + ((f & g) ^ (~f & h)) + 0xc67178f2u + w15;
  t2 = (__funnelshift_r(b, b, 2) ^ __funnelshift_r(b, b, 13) ^ __funnelshift_r(b, b, 22)) + ((b & c) ^ (b & d) ^ (c & d));
  e += t1; a = t1 + t2;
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
#ifdef QSB_RIPEMD_INLINE
#define QSB_RIPEMD_ATTR __forceinline__
#else
#define QSB_RIPEMD_ATTR __noinline__
#endif
__device__ QSB_RIPEMD_ATTR void ripemdBlock(uint32_t* hs, const uint32_t* X) {
  uint32_t x0 = X[0], x1 = X[1], x2 = X[2], x3 = X[3], x4 = X[4], x5 = X[5], x6 = X[6], x7 = X[7], x8 = X[8], x9 = X[9], x10 = X[10], x11 = X[11], x12 = X[12], x13 = X[13], x14 = X[14], x15 = X[15];
  uint32_t al = hs[0], bl = hs[1], cl = hs[2], dl = hs[3], el = hs[4];
  uint32_t ar = al, br = bl, cr = cl, dr = dl, er = el, t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x0 + 0x00000000u, al + (bl ^ cl ^ dl) + x0 + 0x00000000u, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x5 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x5 + 0x50a28be6u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x1 + 0x00000000u, al + (bl ^ cl ^ dl) + x1 + 0x00000000u, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x14 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x14 + 0x50a28be6u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x2 + 0x00000000u, al + (bl ^ cl ^ dl) + x2 + 0x00000000u, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x7 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x7 + 0x50a28be6u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x3 + 0x00000000u, al + (bl ^ cl ^ dl) + x3 + 0x00000000u, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x0 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x0 + 0x50a28be6u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x4 + 0x00000000u, al + (bl ^ cl ^ dl) + x4 + 0x00000000u, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x9 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x9 + 0x50a28be6u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x5 + 0x00000000u, al + (bl ^ cl ^ dl) + x5 + 0x00000000u, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x2 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x2 + 0x50a28be6u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x6 + 0x00000000u, al + (bl ^ cl ^ dl) + x6 + 0x00000000u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x11 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x11 + 0x50a28be6u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x7 + 0x00000000u, al + (bl ^ cl ^ dl) + x7 + 0x00000000u, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x4 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x4 + 0x50a28be6u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x8 + 0x00000000u, al + (bl ^ cl ^ dl) + x8 + 0x00000000u, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x13 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x13 + 0x50a28be6u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x9 + 0x00000000u, al + (bl ^ cl ^ dl) + x9 + 0x00000000u, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x6 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x6 + 0x50a28be6u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x10 + 0x00000000u, al + (bl ^ cl ^ dl) + x10 + 0x00000000u, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x15 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x15 + 0x50a28be6u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x11 + 0x00000000u, al + (bl ^ cl ^ dl) + x11 + 0x00000000u, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x8 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x8 + 0x50a28be6u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x12 + 0x00000000u, al + (bl ^ cl ^ dl) + x12 + 0x00000000u, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x1 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x1 + 0x50a28be6u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x13 + 0x00000000u, al + (bl ^ cl ^ dl) + x13 + 0x00000000u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x10 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x10 + 0x50a28be6u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x14 + 0x00000000u, al + (bl ^ cl ^ dl) + x14 + 0x00000000u, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x3 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x3 + 0x50a28be6u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ cl ^ dl) + x15 + 0x00000000u, al + (bl ^ cl ^ dl) + x15 + 0x00000000u, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ (cr | ~dr)) + x12 + 0x50a28be6u, ar + (br ^ (cr | ~dr)) + x12 + 0x50a28be6u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x7 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x7 + 0x5a827999u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x6 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x6 + 0x5c4dd124u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x4 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x4 + 0x5a827999u, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x11 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x11 + 0x5c4dd124u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x13 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x13 + 0x5a827999u, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x3 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x3 + 0x5c4dd124u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x1 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x1 + 0x5a827999u, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x7 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x7 + 0x5c4dd124u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x10 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x10 + 0x5a827999u, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x0 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x0 + 0x5c4dd124u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x6 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x6 + 0x5a827999u, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x13 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x13 + 0x5c4dd124u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x15 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x15 + 0x5a827999u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x5 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x5 + 0x5c4dd124u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x3 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x3 + 0x5a827999u, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x10 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x10 + 0x5c4dd124u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x12 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x12 + 0x5a827999u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x14 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x14 + 0x5c4dd124u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x0 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x0 + 0x5a827999u, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x15 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x15 + 0x5c4dd124u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x9 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x9 + 0x5a827999u, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x8 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x8 + 0x5c4dd124u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x5 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x5 + 0x5a827999u, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x12 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x12 + 0x5c4dd124u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x2 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x2 + 0x5a827999u, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x4 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x4 + 0x5c4dd124u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x14 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x14 + 0x5a827999u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x9 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x9 + 0x5c4dd124u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x11 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x11 + 0x5a827999u, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x1 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x1 + 0x5c4dd124u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & cl) | (~bl & dl)) + x8 + 0x5a827999u, al + ((bl & cl) | (~bl & dl)) + x8 + 0x5a827999u, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & dr) | (cr & ~dr)) + x2 + 0x5c4dd124u, ar + ((br & dr) | (cr & ~dr)) + x2 + 0x5c4dd124u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x3 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x3 + 0x6ed9eba1u, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x15 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x15 + 0x6d703ef3u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x10 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x10 + 0x6ed9eba1u, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x5 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x5 + 0x6d703ef3u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x14 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x14 + 0x6ed9eba1u, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x1 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x1 + 0x6d703ef3u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x4 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x4 + 0x6ed9eba1u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x3 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x3 + 0x6d703ef3u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x9 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x9 + 0x6ed9eba1u, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x7 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x7 + 0x6d703ef3u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x15 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x15 + 0x6ed9eba1u, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x14 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x14 + 0x6d703ef3u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x8 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x8 + 0x6ed9eba1u, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x6 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x6 + 0x6d703ef3u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x1 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x1 + 0x6ed9eba1u, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x9 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x9 + 0x6d703ef3u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x2 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x2 + 0x6ed9eba1u, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x11 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x11 + 0x6d703ef3u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x7 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x7 + 0x6ed9eba1u, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x8 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x8 + 0x6d703ef3u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x0 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x0 + 0x6ed9eba1u, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x12 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x12 + 0x6d703ef3u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x6 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x6 + 0x6ed9eba1u, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x2 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x2 + 0x6d703ef3u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x13 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x13 + 0x6ed9eba1u, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x10 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x10 + 0x6d703ef3u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x11 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x11 + 0x6ed9eba1u, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x0 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x0 + 0x6d703ef3u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x5 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x5 + 0x6ed9eba1u, 7) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x4 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x4 + 0x6d703ef3u, 7) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl | ~cl) ^ dl) + x12 + 0x6ed9eba1u, al + ((bl | ~cl) ^ dl) + x12 + 0x6ed9eba1u, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br | ~cr) ^ dr) + x13 + 0x6d703ef3u, ar + ((br | ~cr) ^ dr) + x13 + 0x6d703ef3u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x1 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x1 + 0x8f1bbcdcu, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x8 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x8 + 0x7a6d76e9u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x9 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x9 + 0x8f1bbcdcu, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x6 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x6 + 0x7a6d76e9u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x11 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x11 + 0x8f1bbcdcu, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x4 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x4 + 0x7a6d76e9u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x10 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x10 + 0x8f1bbcdcu, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x1 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x1 + 0x7a6d76e9u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x0 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x0 + 0x8f1bbcdcu, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x3 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x3 + 0x7a6d76e9u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x8 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x8 + 0x8f1bbcdcu, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x11 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x11 + 0x7a6d76e9u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x12 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x12 + 0x8f1bbcdcu, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x15 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x15 + 0x7a6d76e9u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x4 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x4 + 0x8f1bbcdcu, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x0 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x0 + 0x7a6d76e9u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x13 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x13 + 0x8f1bbcdcu, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x5 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x5 + 0x7a6d76e9u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x3 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x3 + 0x8f1bbcdcu, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x12 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x12 + 0x7a6d76e9u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x7 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x7 + 0x8f1bbcdcu, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x2 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x2 + 0x7a6d76e9u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x15 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x15 + 0x8f1bbcdcu, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x13 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x13 + 0x7a6d76e9u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x14 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x14 + 0x8f1bbcdcu, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x9 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x9 + 0x7a6d76e9u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x5 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x5 + 0x8f1bbcdcu, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x7 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x7 + 0x7a6d76e9u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x6 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x6 + 0x8f1bbcdcu, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x10 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x10 + 0x7a6d76e9u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + ((bl & dl) | (cl & ~dl)) + x2 + 0x8f1bbcdcu, al + ((bl & dl) | (cl & ~dl)) + x2 + 0x8f1bbcdcu, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + ((br & cr) | (~br & dr)) + x14 + 0x7a6d76e9u, ar + ((br & cr) | (~br & dr)) + x14 + 0x7a6d76e9u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x4 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x4 + 0xa953fd4eu, 9) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x12 + 0x00000000u, ar + (br ^ cr ^ dr) + x12 + 0x00000000u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x0 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x0 + 0xa953fd4eu, 15) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x15 + 0x00000000u, ar + (br ^ cr ^ dr) + x15 + 0x00000000u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x5 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x5 + 0xa953fd4eu, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x10 + 0x00000000u, ar + (br ^ cr ^ dr) + x10 + 0x00000000u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x9 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x9 + 0xa953fd4eu, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x4 + 0x00000000u, ar + (br ^ cr ^ dr) + x4 + 0x00000000u, 9) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x7 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x7 + 0xa953fd4eu, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x1 + 0x00000000u, ar + (br ^ cr ^ dr) + x1 + 0x00000000u, 12) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x12 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x12 + 0xa953fd4eu, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x5 + 0x00000000u, ar + (br ^ cr ^ dr) + x5 + 0x00000000u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x2 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x2 + 0xa953fd4eu, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x8 + 0x00000000u, ar + (br ^ cr ^ dr) + x8 + 0x00000000u, 14) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x10 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x10 + 0xa953fd4eu, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x7 + 0x00000000u, ar + (br ^ cr ^ dr) + x7 + 0x00000000u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x14 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x14 + 0xa953fd4eu, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x6 + 0x00000000u, ar + (br ^ cr ^ dr) + x6 + 0x00000000u, 8) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x1 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x1 + 0xa953fd4eu, 12) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x2 + 0x00000000u, ar + (br ^ cr ^ dr) + x2 + 0x00000000u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x3 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x3 + 0xa953fd4eu, 13) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x13 + 0x00000000u, ar + (br ^ cr ^ dr) + x13 + 0x00000000u, 6) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x8 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x8 + 0xa953fd4eu, 14) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x14 + 0x00000000u, ar + (br ^ cr ^ dr) + x14 + 0x00000000u, 5) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x11 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x11 + 0xa953fd4eu, 11) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x0 + 0x00000000u, ar + (br ^ cr ^ dr) + x0 + 0x00000000u, 15) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x6 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x6 + 0xa953fd4eu, 8) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x3 + 0x00000000u, ar + (br ^ cr ^ dr) + x3 + 0x00000000u, 13) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x15 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x15 + 0xa953fd4eu, 5) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x9 + 0x00000000u, ar + (br ^ cr ^ dr) + x9 + 0x00000000u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = __funnelshift_l(al + (bl ^ (cl | ~dl)) + x13 + 0xa953fd4eu, al + (bl ^ (cl | ~dl)) + x13 + 0xa953fd4eu, 6) + el; al = el; el = dl; dl = __funnelshift_l(cl, cl, 10); cl = bl; bl = t;
  t = __funnelshift_l(ar + (br ^ cr ^ dr) + x11 + 0x00000000u, ar + (br ^ cr ^ dr) + x11 + 0x00000000u, 11) + er; ar = er; er = dr; dr = __funnelshift_l(cr, cr, 10); cr = br; br = t;
  t = hs[1] + cl + dr; hs[1] = hs[2] + dl + er; hs[2] = hs[3] + el + ar; hs[3] = hs[4] + al + br; hs[4] = hs[0] + bl + cr; hs[0] = t;
}
__device__ __forceinline__ void ripemd(uint32_t* out, const uint32_t* X) {
  out[0] = 0x67452301u; out[1] = 0xefcdab89u; out[2] = 0x98badcfeu; out[3] = 0x10325476u; out[4] = 0xc3d2e1f0u;
  ripemdBlock(out, X);
}
__device__ void ripemdKey65(uint32_t* out, uint32_t prefix, const uint32_t* x, const uint32_t* y) {
  uint32_t X[16];
  X[0] = prefix | (__byte_perm(x[7], 0, 0x0123) << 8);
#pragma unroll
  for (int k = 1; k < 8; k++) X[k] = (__byte_perm(x[8 - k], 0, 0x0123) >> 24) | (__byte_perm(x[7 - k], 0, 0x0123) << 8);
  X[8] = (__byte_perm(x[0], 0, 0x0123) >> 24) | (__byte_perm(y[7], 0, 0x0123) << 8);
#pragma unroll
  for (int k = 9; k < 16; k++) X[k] = (__byte_perm(y[16 - k], 0, 0x0123) >> 24) | (__byte_perm(y[15 - k], 0, 0x0123) << 8);
  out[0] = 0x67452301u; out[1] = 0xefcdab89u; out[2] = 0x98badcfeu; out[3] = 0x10325476u; out[4] = 0xc3d2e1f0u;
  ripemdBlock(out, X);
#pragma unroll
  for (int k = 0; k < 16; k++) X[k] = 0;
  X[0] = (__byte_perm(y[0], 0, 0x0123) >> 24) | 0x8000u;
  X[14] = 520;
  ripemdBlock(out, X);
}

__device__ __forceinline__ uint32_t hb(const uint32_t* h, int k) { return (h[k >> 2] >> (8 * (k & 3))) & 255u; }
__device__ bool testLevel(const uint32_t* h) {
  uint32_t h3 = hb(h, 3);
  if (hb(h, 0) != 0x30u || h3 < 1 || h3 > 12) return false;
  uint32_t sl = hb(h, 5 + h3);
  return sl >= 1 && 6 + h3 + sl <= 19;
}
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


__device__ void mul4(J& acc, const uint32_t* z, const uint32_t* __restrict__ tbl) {
  bool started = false;
  for (int j = 0; j < 64; j++) {
    uint32_t limb = z[7 - (j >> 3)];
    uint32_t d = (limb >> (4 * (j & 7))) & 15u;
    if (!d) continue;
    const uint32_t* q = tbl + (j * 16 + d) * 16;
    if (!started) { memcpy(acc.x, q, 32); memcpy(acc.y, q + 8, 32); memset(acc.z, 0, 32); acc.z[0] = 1; started = true; }
    else madd(acc, q, q + 8);
  }
}
#ifndef QW
#define QW 24
#endif
#define QWIN ((256 + QW - 1) / QW)
__device__ __forceinline__ uint32_t digitAt(const uint32_t* z, uint32_t bit) {
  uint32_t wi = bit >> 5, sh = bit & 31;
  uint64_t lo = z[7 - wi], hi = wi + 1 < 8 ? z[6 - wi] : 0;
  return (uint32_t)(((hi << 32) | lo) >> sh) & ((1u << QW) - 1u);
}
__device__ void mul16(J& acc, const uint32_t* z, const uint32_t* __restrict__ big) {
  bool started = false;
  for (int j = 0; j < QWIN; j++) {
    uint32_t d = digitAt(z, j * QW);
    if (!d) continue;
    const uint4* q = (const uint4*)(big + (((size_t)j << QW) + d) * 16);
    uint4 a = __ldg(q), b = __ldg(q + 1), c = __ldg(q + 2), e = __ldg(q + 3);
    uint32_t qx[8] = {a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w}, qy[8] = {c.x, c.y, c.z, c.w, e.x, e.y, e.z, e.w};
    if (!started) { memcpy(acc.x, qx, 32); memcpy(acc.y, qy, 32); memset(acc.z, 0, 32); acc.z[0] = 1; started = true; }
    else madd(acc, qx, qy);
  }
}
__global__ void buildBig(const uint32_t* __restrict__ tbl, uint32_t* big, size_t total) {
  size_t e = (size_t)blockIdx.x * blockDim.x + threadIdx.x;
  if (e >= total) return;
  uint32_t j = (uint32_t)(e >> QW), d = (uint32_t)(e & ((1u << QW) - 1u));
  if (!d) return;
  uint32_t s[8] = {0, 0, 0, 0, 0, 0, 0, 0};
  uint32_t bit = j * QW, wi = bit >> 5, sh = bit & 31;
  uint64_t v = (uint64_t)d << sh;
  s[7 - wi] = (uint32_t)v;
  if (wi + 1 < 8) s[6 - wi] = (uint32_t)(v >> 32);
  J acc; mul4(acc, s, tbl);
  uint32_t zi[8], zi2[8], zi3[8], x[8], y[8];
  finv(zi, acc.z); fsqr(zi2, zi); fmul(zi3, zi2, zi);
  fmul(x, acc.x, zi2); fmul(y, acc.y, zi3);
  memcpy(big + e * 16, x, 32); memcpy(big + e * 16 + 8, y, 32);
}
__device__ void puzzleHashes(const uint32_t* z, const uint32_t* __restrict__ tbl, const uint32_t* __restrict__ big, uint32_t nc, uint32_t hs[4][5]) {
  J acc;
  if (big) mul16(acc, z, big); else mul4(acc, z, tbl);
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
    ripemd(hs[c], X);
  }
}

#ifndef QB
#define QB 8
#endif
template <class F>
__device__ void batchHashes(uint32_t (*zs)[8], const uint32_t* __restrict__ tbl, const uint32_t* __restrict__ big, uint32_t nc, F onHash) {
  J pts[QB * 4];
  for (int b = 0; b < QB; b++) {
    J acc;
    if (big) mul16(acc, zs[b], big); else mul4(acc, zs[b], tbl);
    for (uint32_t c = 0; c < 4; c++) {
      J& q = pts[b * 4 + c];
      q = acc;
      if (c < nc) madd(q, tbl + 16384 + c * 16, tbl + 16384 + c * 16 + 8);
      else { memset(q.z, 0, 32); q.z[0] = 1; }
    }
  }
  uint32_t pre[QB * 4][8];
  memcpy(pre[0], pts[0].z, 32);
  for (int i = 1; i < QB * 4; i++) fmul(pre[i], pre[i - 1], pts[i].z);
  uint32_t inv[8]; finv(inv, pre[QB * 4 - 1]);
  for (int i = QB * 4 - 1; i >= 0; i--) {
    uint32_t zi[8];
    if (i) { fmul(zi, inv, pre[i - 1]); fmul(inv, inv, pts[i].z); } else memcpy(zi, inv, 32);
    uint32_t c = i & 3;
    if (c >= nc) continue;
    uint32_t zi2[8], zi3[8], x[8], y[8];
    fsqr(zi2, zi); fmul(zi3, zi2, zi);
    fmul(x, pts[i].x, zi2); fmul(y, pts[i].y, zi3);
    uint32_t X[16];
    X[0] = (2u + (y[0] & 1u)) | (__byte_perm(x[7], 0, 0x0123) << 8);
    for (int k = 1; k < 8; k++) X[k] = (__byte_perm(x[8 - k], 0, 0x0123) >> 24) | (__byte_perm(x[7 - k], 0, 0x0123) << 8);
    X[8] = (__byte_perm(x[0], 0, 0x0123) >> 24) | 0x8000u;
    for (int k = 9; k < 14; k++) X[k] = 0;
    X[14] = 264; X[15] = 0;
    uint32_t h[5]; ripemd(h, X);
    onHash(i >> 2, c * 3, h);
    ripemdKey65(h, 4u, x, y);
    onHash(i >> 2, c * 3 + 1, h);
    ripemdKey65(h, 6u + (y[0] & 1u), x, y);
    onHash(i >> 2, c * 3 + 2, h);
  }
}

static uint32_t* makeBig(const uint32_t* dTbl) {
  uint32_t* big;
  size_t total = (size_t)QWIN << QW;
  if (cudaMalloc(&big, total * 64) != cudaSuccess) return nullptr;
  buildBig<<<(unsigned)((total + 127) / 128), 128>>>(dTbl, big, total);
  if (cudaDeviceSynchronize() != cudaSuccess) return nullptr;
  return big;
}
