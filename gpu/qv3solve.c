#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <pthread.h>
#include <stdatomic.h>
#include <immintrin.h>

static const uint32_t K256[64] = {
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};

#define ROR(x, n) (((x) >> (n)) | ((x) << (32 - (n))))
static void compress_c(uint32_t *s, const uint8_t *p) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[4 * i] << 24 | (uint32_t)p[4 * i + 1] << 16 | (uint32_t)p[4 * i + 2] << 8 | p[4 * i + 3];
  for (int i = 16; i < 64; i++) w[i] = w[i - 16] + (ROR(w[i - 15], 7) ^ ROR(w[i - 15], 18) ^ (w[i - 15] >> 3)) + w[i - 7] + (ROR(w[i - 2], 17) ^ ROR(w[i - 2], 19) ^ (w[i - 2] >> 10));
  uint32_t a = s[0], b = s[1], c = s[2], d = s[3], e = s[4], f = s[5], g = s[6], h = s[7];
  for (int i = 0; i < 64; i++) {
    uint32_t t1 = h + (ROR(e, 6) ^ ROR(e, 11) ^ ROR(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i];
    uint32_t t2 = (ROR(a, 2) ^ ROR(a, 13) ^ ROR(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  s[0] += a; s[1] += b; s[2] += c; s[3] += d; s[4] += e; s[5] += f; s[6] += g; s[7] += h;
}

__attribute__((target("sha,sse4.1,ssse3")))
static void compress_ni(uint32_t *state, const uint8_t *data) {
  const __m128i MASK = _mm_set_epi64x(0x0c0d0e0f08090a0bULL, 0x0405060700010203ULL);
  __m128i TMP = _mm_loadu_si128((const __m128i *)&state[0]);
  __m128i S1 = _mm_loadu_si128((const __m128i *)&state[4]);
  TMP = _mm_shuffle_epi32(TMP, 0xB1);
  S1 = _mm_shuffle_epi32(S1, 0x1B);
  __m128i S0 = _mm_alignr_epi8(TMP, S1, 8);
  S1 = _mm_blend_epi16(S1, TMP, 0xF0);
  __m128i A0 = S0, C0 = S1;
  __m128i W[4];
  for (int i = 0; i < 4; i++) W[i] = _mm_shuffle_epi8(_mm_loadu_si128((const __m128i *)(data + 16 * i)), MASK);
  for (int g = 0; g < 16; g++) {
    __m128i cur;
    if (g < 4) cur = W[g];
    else {
      __m128i n = _mm_sha256msg2_epu32(_mm_add_epi32(_mm_sha256msg1_epu32(W[0], W[1]), _mm_alignr_epi8(W[3], W[2], 4)), W[3]);
      W[0] = W[1]; W[1] = W[2]; W[2] = W[3]; W[3] = n; cur = n;
    }
    __m128i m = _mm_add_epi32(cur, _mm_loadu_si128((const __m128i *)&K256[4 * g]));
    S1 = _mm_sha256rnds2_epu32(S1, S0, m);
    m = _mm_shuffle_epi32(m, 0x0E);
    S0 = _mm_sha256rnds2_epu32(S0, S1, m);
  }
  S0 = _mm_add_epi32(S0, A0);
  S1 = _mm_add_epi32(S1, C0);
  TMP = _mm_shuffle_epi32(S0, 0x1B);
  S1 = _mm_shuffle_epi32(S1, 0xB1);
  S0 = _mm_blend_epi16(TMP, S1, 0xF0);
  S1 = _mm_alignr_epi8(S1, TMP, 8);
  _mm_storeu_si128((__m128i *)&state[0], S0);
  _mm_storeu_si128((__m128i *)&state[4], S1);
}

static void (*compress)(uint32_t *, const uint8_t *) = compress_c;

typedef struct { uint32_t s[8]; uint8_t buf[64]; uint32_t n; uint64_t total; } Ctx;
static const uint32_t IV[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
static void init(Ctx *c) { memcpy(c->s, IV, 32); c->n = 0; c->total = 0; }
static void update(Ctx *c, const uint8_t *p, size_t len) {
  c->total += len;
  if (c->n) {
    size_t k = 64 - c->n; if (k > len) k = len;
    memcpy(c->buf + c->n, p, k); c->n += k; p += k; len -= k;
    if (c->n == 64) { compress(c->s, c->buf); c->n = 0; }
  }
  while (len >= 64) { compress(c->s, p); p += 64; len -= 64; }
  if (len) { memcpy(c->buf, p, len); c->n = len; }
}
static void final(Ctx *c, uint8_t *out) {
  uint64_t bits = c->total * 8;
  uint8_t pad = 0x80; update(c, &pad, 1);
  uint8_t z = 0; while (c->n != 56) update(c, &z, 1);
  uint8_t L[8]; for (int i = 0; i < 8; i++) L[i] = bits >> (56 - 8 * i);
  update(c, L, 8);
  for (int i = 0; i < 8; i++) { out[4 * i] = c->s[i] >> 24; out[4 * i + 1] = c->s[i] >> 16; out[4 * i + 2] = c->s[i] >> 8; out[4 * i + 3] = c->s[i]; }
}
static void sha256d(Ctx *c, uint8_t *out) {
  uint8_t h[32]; final(c, h);
  Ctx d; init(&d); update(&d, h, 32); final(&d, out);
}

typedef struct { uint64_t v[4]; } U256;
static const U256 Q = {{0xBFD25E8CD0364141ULL, 0xBAAEDCE6AF48A03BULL, 0xFFFFFFFFFFFFFFFEULL, 0xFFFFFFFFFFFFFFFFULL}};
static U256 HALFQ;
static int cmp(const U256 *a, const U256 *b) { for (int i = 3; i >= 0; i--) { if (a->v[i] != b->v[i]) return a->v[i] < b->v[i] ? -1 : 1; } return 0; }
static U256 sub(U256 a, U256 b) { U256 r; unsigned __int128 br = 0; for (int i = 0; i < 4; i++) { unsigned __int128 x = (unsigned __int128)a.v[i] - b.v[i] - (uint64_t)br; r.v[i] = (uint64_t)x; br = (x >> 64) ? 1 : 0; } return r; }
static U256 add(U256 a, U256 b, int *carry) { U256 r; unsigned __int128 c = 0; for (int i = 0; i < 4; i++) { c += (unsigned __int128)a.v[i] + b.v[i]; r.v[i] = (uint64_t)c; c >>= 64; } *carry = (int)c; return r; }
static U256 modq(U256 a) { if (cmp(&a, &Q) >= 0) a = sub(a, Q); return a; }
static U256 subq(U256 a, U256 b) { if (cmp(&a, &b) >= 0) return sub(a, b); return sub(add(a, Q, &(int){0}), b); }
static U256 addq(U256 a, U256 b) { int c; U256 r = add(a, b, &c); if (c || cmp(&r, &Q) >= 0) r = sub(r, Q); return r; }
static U256 frombe(const uint8_t *b) { U256 r; for (int i = 0; i < 4; i++) { uint64_t x = 0; for (int k = 0; k < 8; k++) x = x << 8 | b[8 * (3 - i) + k]; r.v[i] = x; } return r; }
static void tobe(U256 a, uint8_t *b) { for (int i = 0; i < 4; i++) for (int k = 0; k < 8; k++) b[8 * (3 - i) + k] = a.v[i] >> (56 - 8 * k); }

static U256 *cand; static int ncand; static U256 LO, HI;
static int cmpu(const void *a, const void *b) { return cmp(a, b); }
static int near_ok(U256 d, U256 c) {
  U256 u = subq(d, c);
  if (cmp(&u, &HALFQ) > 0) u = sub(Q, u);
  return cmp(&u, &LO) >= 0 && cmp(&u, &HI) < 0;
}
static int predicate(U256 z0, U256 z1) {
  U256 t = subq(z0, z1), d = addq(t, t);
  int lo = 0, hi = ncand;
  while (lo < hi) { int m = (lo + hi) >> 1; if (cmp(&cand[m], &d) <= 0) lo = m + 1; else hi = m; }
  int a = (lo - 1 + ncand) % ncand, b = lo % ncand;
  return near_ok(d, cand[a]) || near_ok(d, cand[b]);
}
static void set_range(int b) {
  memset(&LO, 0, sizeof LO); memset(&HI, 0, sizeof HI);
  int lb = 8 * b - 9, hb = 8 * b - 1;
  LO.v[lb / 64] = 1ULL << (lb % 64); HI.v[hb / 64] = 1ULL << (hb % 64);
}

static uint8_t *unhex(const char *h, size_t *len) {
  size_t n = strlen(h) / 2; uint8_t *o = malloc(n + 1);
  for (size_t i = 0; i < n; i++) { unsigned x; sscanf(h + 2 * i, "%2x", &x); o[i] = x; }
  *len = n; return o;
}
static char *field(char **line) { char *s = *line; char *sp = strchr(s, ' '); if (sp) { *sp = 0; *line = sp + 1; } else *line = s + strlen(s); return s; }

static atomic_int found; static atomic_ullong tries;
static int nthreads = 16;

static uint8_t *P0, *P1, *TT; static size_t nP0, nP1, nTT; static size_t seqAt, lockAt;
static Ctx base0, base1; static uint64_t nstart, ncount; static atomic_ullong nnext; static uint64_t hitNonce;

static void *stage0(void *arg) {
  (void)arg;
  uint8_t *tail = malloc(nTT); memcpy(tail, TT, nTT);
  for (;;) {
    uint64_t chunk = atomic_fetch_add(&nnext, 4096);
    if (chunk >= ncount || atomic_load(&found)) break;
    uint64_t end = chunk + 4096 > ncount ? ncount : chunk + 4096;
    for (uint64_t k = chunk; k < end; k++) {
      uint64_t n = nstart + k;
      uint32_t lt = 500000000u + (uint32_t)(n % 1200000000ULL), sq = 0x80000000u + (uint32_t)(n / 1200000000ULL);
      for (int i = 0; i < 4; i++) { tail[seqAt + i] = sq >> (8 * i); tail[lockAt + i] = lt >> (8 * i); }
      uint8_t h0[32], h1[32];
      Ctx c = base0; update(&c, tail, nTT); sha256d(&c, h1);
      c = base1; update(&c, tail, nTT); sha256d(&c, h0);
      if (predicate(modq(frombe(h0)), modq(frombe(h1)))) { if (!atomic_exchange(&found, 1)) hitNonce = n; break; }
    }
    atomic_fetch_add(&tries, end - chunk);
  }
  free(tail); return NULL;
}

static uint8_t *pairs, *btail; static size_t nbtail; static int K, t, *pool, npool; static Ctx *pre; static U256 Z0;
static atomic_int nextFirst; static int hitPicks[16];

static void finish_try(Ctx *c, int last, int *picks) {
  Ctx f = *c;
  if (last + 1 < K) update(&f, pairs + 31 * (last + 1), 31 * (K - last - 1));
  update(&f, btail, nbtail); update(&f, TT, nTT);
  uint8_t h[32]; sha256d(&f, h);
  if (predicate(Z0, modq(frombe(h)))) { if (!atomic_exchange(&found, 1)) memcpy(hitPicks, picks, sizeof(int) * t); }
}

static __thread uint64_t local_tries;
static void rec(int level, int pi, Ctx run, int pos, int *picks) {
  for (int q = pi; q <= npool - (t - level) && !atomic_load(&found); q++) {
    int e = pool[q];
    if (e > pos) update(&run, pairs + 31 * pos, 31 * (e - pos));
    pos = e;
    Ctx sel = run; update(&sel, pairs + 31 * e + 10, 21);
    picks[level] = e;
    if (level + 1 == t) { finish_try(&sel, e, picks); local_tries++; }
    else rec(level + 1, q + 1, sel, e + 1, picks);
    update(&run, pairs + 31 * e, 31); pos = e + 1;
  }
}

static void *stagei(void *arg) {
  (void)arg; int picks[16];
  for (;;) {
    int q = atomic_fetch_add(&nextFirst, 1);
    if (q > npool - t || atomic_load(&found)) break;
    int e = pool[q];
    Ctx sel = pre[e]; update(&sel, pairs + 31 * e + 10, 21);
    picks[0] = e; local_tries = 0;
    if (t == 1) { finish_try(&sel, e, picks); local_tries = 1; }
    else rec(1, q + 1, sel, e + 1, picks);
    atomic_fetch_add(&tries, local_tries);
  }
  return NULL;
}

static U256 cdist(U256 a, U256 b) { U256 u = subq(a, b); if (cmp(&u, &HALFQ) > 0) u = sub(Q, u); return u; }
static int predicate_range(U256 z0, U256 z1, const U256 *lo, const U256 *hi) {
  U256 t = subq(z0, z1), d = addq(t, t);
  int a = 0, b = ncand;
  while (a < b) { int m = (a + b) >> 1; if (cmp(&cand[m], &d) <= 0) a = m + 1; else b = m; }
  for (int k = 0; k < ncand; k++) {
    U256 u = cdist(d, cand[(a - 1 - k + 2 * ncand) % ncand]);
    if (cmp(&u, hi) >= 0) break;
    if (cmp(&u, lo) >= 0) return 1;
  }
  for (int k = 0; k < ncand; k++) {
    U256 u = cdist(d, cand[(a + k) % ncand]);
    if (cmp(&u, hi) >= 0) break;
    if (cmp(&u, lo) >= 0) return 1;
  }
  return 0;
}

static pthread_mutex_t hitLock4 = PTHREAD_MUTEX_INITIALIZER;
static int H4; static U256 LO4[16], HI4[16]; static Ctx base4[17]; static uint64_t hit4;
static uint8_t bucket0[1 << 20];
static void mark_buckets(void) {
  memset(bucket0, 0, sizeof bucket0);
  for (int i = 0; i < ncand; i++) {
    U256 lo = subq(cand[i], HI4[0]), hi = addq(cand[i], HI4[0]);
    uint32_t a = lo.v[3] >> 44, b = hi.v[3] >> 44;
    for (uint32_t k = a; ; k = (k + 1) & ((1 << 20) - 1)) { bucket0[k] = 1; if (k == b) break; }
    U256 nlo = subq(Q, hi), nhi = subq(Q, lo);
    a = nlo.v[3] >> 44; b = nhi.v[3] >> 44;
    for (uint32_t k = a; ; k = (k + 1) & ((1 << 20) - 1)) { bucket0[k] = 1; if (k == b) break; }
  }
}
static uint32_t mid4[17][8]; static uint8_t tail4[17][128]; static int nblk4[17], lockAt4[17];
static void prep4(int k, const uint8_t *p, size_t len) {
  Ctx c; init(&c); size_t full = len / 64 * 64; update(&c, p, full); memcpy(mid4[k], c.s, 32);
  size_t r = len - full; uint8_t *t = tail4[k]; memset(t, 0, 128); memcpy(t, p + full, r);
  lockAt4[k] = r; t[r + 4] = 1; t[r + 8] = 0x80;
  nblk4[k] = r + 8 + 1 + 8 <= 64 ? 1 : 2;
  uint64_t bits = (uint64_t)(len + 8) * 8; for (int i = 0; i < 8; i++) t[64 * nblk4[k] - 1 - i] = bits >> (8 * i);
}
static void digest4(int k, uint32_t lt, U256 *z) {
  uint8_t t[128]; memcpy(t, tail4[k], 64 * nblk4[k]);
  int a = lockAt4[k]; t[a] = lt; t[a + 1] = lt >> 8; t[a + 2] = lt >> 16; t[a + 3] = lt >> 24;
  uint32_t s1[8]; memcpy(s1, mid4[k], 32);
  for (int b = 0; b < nblk4[k]; b++) compress(s1, t + 64 * b);
  uint8_t blk[64] = {0};
  for (int i = 0; i < 8; i++) { blk[4 * i] = s1[i] >> 24; blk[4 * i + 1] = s1[i] >> 16; blk[4 * i + 2] = s1[i] >> 8; blk[4 * i + 3] = s1[i]; }
  blk[32] = 0x80; blk[62] = 0x01; blk[63] = 0x00;
  uint32_t s2[8]; memcpy(s2, IV, 32); compress(s2, blk);
  uint8_t h[32]; for (int i = 0; i < 8; i++) { h[4 * i] = s2[i] >> 24; h[4 * i + 1] = s2[i] >> 16; h[4 * i + 2] = s2[i] >> 8; h[4 * i + 3] = s2[i]; }
  *z = modq(frombe(h));
}
static void range_for(int b, U256 *lo, U256 *hi) {
  memset(lo, 0, sizeof *lo); memset(hi, 0, sizeof *hi);
  int lb = 8 * b - 9, hb = 8 * b - 1;
  lo->v[lb / 64] = 1ULL << (lb % 64); hi->v[hb / 64] = 1ULL << (hb % 64);
}
static void *stage4(void *arg) {
  (void)arg;
  for (;;) {
    uint64_t chunk = atomic_fetch_add(&nnext, 4096);
    if (chunk >= ncount) break;
    if (atomic_load(&found)) { pthread_mutex_lock(&hitLock4); int past = nstart + chunk > hit4; pthread_mutex_unlock(&hitLock4); if (past) break; }
    uint64_t end = chunk + 4096 > ncount ? ncount : chunk + 4096;
    for (uint64_t k = chunk; k < end; k++) {
      uint64_t n = nstart + k;
      uint32_t lt = 500000000u + (uint32_t)n;
      U256 z[17]; int have = 0, ok = 1;
      digest4(0, lt, &z[0]); digest4(1, lt, &z[1]); have = 2;
      { U256 t = subq(z[1], z[0]), d = addq(t, t); if (!bucket0[d.v[3] >> 44]) continue; }
      for (int l = 0; l < H4 && ok; l++) {
        while (have <= l + 1) { digest4(have, lt, &z[have]); have++; }
        if (!predicate_range(z[l + 1], z[l], &LO4[l], &HI4[l])) ok = 0;
      }
      if (ok) { pthread_mutex_lock(&hitLock4); if (!found || n < hit4) hit4 = n; atomic_store(&found, 1); pthread_mutex_unlock(&hitLock4); break; }
    }
    atomic_fetch_add(&tries, end - chunk);
  }
  return NULL;
}

static void load_cands(char **line) {
  int n = atoi(field(line)); ncand = 2 * n; cand = malloc(sizeof(U256) * ncand);
  for (int i = 0; i < n; i++) { size_t l; uint8_t *b = unhex(field(line), &l); cand[2 * i] = frombe(b); cand[2 * i + 1] = sub(Q, cand[2 * i]); free(b); }
  qsort(cand, ncand, sizeof(U256), cmpu);
}

int main(int argc, char **argv) {
  __builtin_cpu_init();
  if (__builtin_cpu_supports("sha")) compress = compress_ni;
  HALFQ = Q; for (int i = 0; i < 4; i++) HALFQ.v[i] = (Q.v[i] >> 1) | (i < 3 ? Q.v[i + 1] << 63 : 0);
  if (argc > 2) nthreads = atoi(argv[2]);
  if (nthreads < 1 || nthreads > 64) { fprintf(stderr, "threads must be 1 to 64\n"); return 2; }
  if (argc > 1 && !strcmp(argv[1], "selftest")) {
    uint8_t out[32]; Ctx c; init(&c); update(&c, (const uint8_t *)"abc", 3); final(&c, out);
    for (int i = 0; i < 32; i++) printf("%02x", out[i]);
    uint8_t big[1000]; for (int i = 0; i < 1000; i++) big[i] = i * 7;
    compress = compress_c; init(&c); update(&c, big, 1000); uint8_t a[32]; final(&c, a);
    if (__builtin_cpu_supports("sha")) compress = compress_ni;
    init(&c); update(&c, big, 1000); uint8_t b2[32]; final(&c, b2);
    printf(" %s %s\n", memcmp(a, b2, 32) ? "MISMATCH" : "ni==c", compress == compress_ni ? "sha-ni" : "portable");
    return 0;
  }
  size_t cap = 1 << 26; char *buf = malloc(cap); size_t len = fread(buf, 1, cap - 1, stdin); buf[len] = 0;
  char *line = buf; char *kind = field(&line);
  pthread_t th[64];
  if (!strcmp(kind, "S0")) {
    int D = atoi(field(&line)); set_range(D - 28); load_cands(&line);
    P0 = unhex(field(&line), &nP0); P1 = unhex(field(&line), &nP1); TT = unhex(field(&line), &nTT);
    seqAt = atoi(field(&line)); lockAt = atoi(field(&line)); nstart = strtoull(field(&line), 0, 10); ncount = strtoull(field(&line), 0, 10);
    init(&base0); update(&base0, P0, nP0); init(&base1); update(&base1, P1, nP1);
    for (int i = 0; i < nthreads; i++) pthread_create(&th[i], 0, stage0, 0);
    for (int i = 0; i < nthreads; i++) pthread_join(th[i], 0);
    if (found) printf("HIT0 %llu\n", (unsigned long long)hitNonce); else printf("NONE0\n");
  } else if (!strcmp(kind, "V4")) {
    H4 = atoi(field(&line));
    for (int l = 0; l < H4; l++) range_for(atoi(field(&line)) - 28, &LO4[l], &HI4[l]);
    load_cands(&line);
    for (int k = 0; k <= H4; k++) { size_t l; uint8_t *p = unhex(field(&line), &l); prep4(k, p, l); free(p); }
    nstart = strtoull(field(&line), 0, 10); ncount = strtoull(field(&line), 0, 10);
    mark_buckets();
    for (int i = 0; i < nthreads; i++) pthread_create(&th[i], 0, stage4, 0);
    for (int i = 0; i < nthreads; i++) pthread_join(th[i], 0);
    if (found) printf("HIT4 %llu\n", (unsigned long long)hit4); else printf("NONE4\n");
  } else if (!strcmp(kind, "SI")) {
    int D = atoi(field(&line)); set_range(D - 28); load_cands(&line);
    size_t l; uint8_t *z = unhex(field(&line), &l); Z0 = modq(frombe(z));
    size_t nh, na, np; uint8_t *H = unhex(field(&line), &nh), *A = unhex(field(&line), &na);
    pairs = unhex(field(&line), &np); K = np / 31;
    btail = unhex(field(&line), &nbtail); TT = unhex(field(&line), &nTT);
    t = atoi(field(&line)); npool = atoi(field(&line)); pool = malloc(sizeof(int) * npool);
    for (int i = 0; i < npool; i++) pool[i] = atoi(field(&line));
    pre = malloc(sizeof(Ctx) * (K + 1)); init(&pre[0]); update(&pre[0], H, nh); update(&pre[0], A, na);
    for (int e = 0; e < K; e++) { pre[e + 1] = pre[e]; update(&pre[e + 1], pairs + 31 * e, 31); }
    for (int i = 0; i < nthreads; i++) pthread_create(&th[i], 0, stagei, 0);
    for (int i = 0; i < nthreads; i++) pthread_join(th[i], 0);
    if (found) { printf("HITI"); for (int i = 0; i < t; i++) printf(" %d", hitPicks[i]); printf("\n"); } else printf("NONEI\n");
  }
  fprintf(stderr, "%llu tries\n", (unsigned long long)atomic_load(&tries));
  return 0;
}
