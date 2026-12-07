@group(0) @binding(0) var<storage, read> prm: array<u32>;
@group(0) @binding(1) var<storage, read> cand: array<u32>;
@group(0) @binding(2) var<storage, read_write> outb: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> dbg: array<u32>;

var<private> SK = array<u32, 64>(
  0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u, 0x923f82a4u, 0xab1c5ed5u,
  0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u, 0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u,
  0xe49b69c1u, 0xefbe4786u, 0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
  0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u, 0x06ca6351u, 0x14292967u,
  0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u, 0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u,
  0xa2bfe8a1u, 0xa81a664bu, 0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
  0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au, 0x5b9cca4fu, 0x682e6ff3u,
  0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u, 0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u);

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }
fn shaBlock(st: array<u32, 8>, blk: array<u32, 16>) -> array<u32, 8> {
  var w: array<u32, 64>;
  for (var i = 0u; i < 16u; i++) { w[i] = blk[i]; }
  for (var i = 16u; i < 64u; i++) {
    let s0 = rotr(w[i - 15u], 7u) ^ rotr(w[i - 15u], 18u) ^ (w[i - 15u] >> 3u);
    let s1 = rotr(w[i - 2u], 17u) ^ rotr(w[i - 2u], 19u) ^ (w[i - 2u] >> 10u);
    w[i] = w[i - 16u] + s0 + w[i - 7u] + s1;
  }
  var a = st[0]; var b = st[1]; var c = st[2]; var d = st[3]; var e = st[4]; var f = st[5]; var g = st[6]; var h = st[7];
  for (var i = 0u; i < 64u; i++) {
    let S1 = rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u);
    let t1 = h + S1 + ((e & f) ^ (~e & g)) + SK[i] + w[i];
    let S0 = rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u);
    let t2 = S0 + ((a & b) ^ (a & c) ^ (b & c));
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  return array<u32, 8>(st[0] + a, st[1] + b, st[2] + c, st[3] + d, st[4] + e, st[5] + f, st[6] + g, st[7] + h);
}


const P_MID = 0u;
const P_TAIL = 16u;
const P_BLOCKS = 80u;
const P_LOCK = 82u;
const P_BASE = 84u;
const P_COUNT = 85u;
const P_NCAND = 86u;
const P_LO = 88u;
const P_HI = 96u;
const P_MODE = 104u;

alias U = array<u32, 8>;

fn qv() -> U { return U(0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFEu, 0xBAAEDCE6u, 0xAF48A03Bu, 0xBFD25E8Cu, 0xD0364141u); }
fn halfq() -> U { return U(0x7FFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0x5D576E73u, 0x57A4501Du, 0xDFE92F46u, 0x681B20A0u); }

fn cmpU(a: U, b: U) -> i32 {
  for (var i = 0u; i < 8u; i++) { if (a[i] != b[i]) { if (a[i] < b[i]) { return -1; } return 1; } }
  return 0;
}
fn subU(a: U, b: U) -> U {
  var r: U; var br = 0u;
  for (var k = 0u; k < 8u; k++) {
    let i = 7u - k;
    let d = a[i] - b[i];
    let b1 = select(0u, 1u, a[i] < b[i]);
    let d2 = d - br;
    let b2 = select(0u, 1u, d < br);
    r[i] = d2; br = b1 | b2;
  }
  return r;
}
fn borrowU(a: U, b: U) -> bool { return cmpU(a, b) < 0; }
fn addCarry(a: U, b: U, r: ptr<function, U>) -> u32 {
  var c = 0u;
  for (var k = 0u; k < 8u; k++) {
    let i = 7u - k;
    let s = a[i] + b[i];
    let c1 = select(0u, 1u, s < a[i]);
    let s2 = s + c;
    let c2 = select(0u, 1u, s2 < s);
    (*r)[i] = s2; c = c1 | c2;
  }
  return c;
}
fn modq(a: U) -> U { if (cmpU(a, qv()) >= 0) { return subU(a, qv()); } return a; }
fn subq(a: U, b: U) -> U {
  if (!borrowU(a, b)) { return subU(a, b); }
  var t: U; let c = addCarry(a, qv(), &t);
  return subU(t, b);
}
fn addq(a: U, b: U) -> U {
  var r: U; let c = addCarry(a, b, &r);
  if (c != 0u || cmpU(r, qv()) >= 0) { return subU(r, qv()); }
  return r;
}
fn candAt(i: u32) -> U {
  let b = 8u * i;
  return U(cand[b], cand[b + 1u], cand[b + 2u], cand[b + 3u], cand[b + 4u], cand[b + 5u], cand[b + 6u], cand[b + 7u]);
}
fn loadU(at: u32) -> U { return U(prm[at], prm[at + 1u], prm[at + 2u], prm[at + 3u], prm[at + 4u], prm[at + 5u], prm[at + 6u], prm[at + 7u]); }
fn cdist(d: U, c: U) -> U {
  var u = subq(d, c);
  if (cmpU(u, halfq()) > 0) { u = subU(qv(), u); }
  return u;
}
fn predicate(z0: U, z1: U) -> bool {
  let t = subq(z0, z1);
  let d = addq(t, t);
  let n = prm[P_NCAND];
  let lo = loadU(P_LO); let hi = loadU(P_HI);
  var a = 0u; var b = n;
  loop { if (a >= b) { break; } let m = (a + b) >> 1u; if (cmpU(candAt(m), d) <= 0) { a = m + 1u; } else { b = m; } }
  for (var k = 0u; k < n; k++) {
    let u = cdist(d, candAt((a + 2u * n - 1u - k) % n));
    if (cmpU(u, hi) >= 0) { break; }
    if (cmpU(u, lo) >= 0) { return true; }
  }
  for (var k = 0u; k < n; k++) {
    let u = cdist(d, candAt((a + k) % n));
    if (cmpU(u, hi) >= 0) { break; }
    if (cmpU(u, lo) >= 0) { return true; }
  }
  return false;
}
fn digestAt(k: u32, lt: u32) -> U {
  var st: array<u32, 8>;
  for (var i = 0u; i < 8u; i++) { st[i] = prm[P_MID + 8u * k + i]; }
  let at = prm[P_LOCK + k];
  for (var b = 0u; b < prm[P_BLOCKS + k]; b++) {
    var blk: array<u32, 16>;
    for (var i = 0u; i < 16u; i++) { blk[i] = prm[P_TAIL + 32u * k + 16u * b + i]; }
    for (var j = 0u; j < 4u; j++) {
      let p = at + j;
      if (p >= 64u * b && p < 64u * b + 64u) {
        let q = p - 64u * b; let sh = 24u - 8u * (q & 3u);
        blk[q >> 2u] = (blk[q >> 2u] & ~(255u << sh)) | (((lt >> (8u * j)) & 255u) << sh);
      }
    }
    st = shaBlock(st, blk);
  }
  var b2: array<u32, 16>;
  for (var i = 0u; i < 8u; i++) { b2[i] = st[i]; }
  b2[8] = 0x80000000u; b2[15] = 256u;
  let o = shaBlock(array<u32, 8>(0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u), b2);
  return modq(U(o[0], o[1], o[2], o[3], o[4], o[5], o[6], o[7]));
}

@compute @workgroup_size(64)
fn search(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= prm[P_COUNT]) { return; }
  let lt = 500000000u + prm[P_BASE] + i;
  let z1 = digestAt(0u, lt);
  let z0 = digestAt(1u, lt);
  if (prm[P_MODE] == 1u && i < 16u) { for (var k = 0u; k < 8u; k++) { dbg[i * 16u + k] = z1[k]; dbg[i * 16u + 8u + k] = z0[k]; } }
  if (predicate(z0, z1)) {
    let s = atomicAdd(&outb[0], 1u);
    if (s < 4095u) { atomicStore(&outb[1u + s], prm[P_BASE] + i); }
  }
}
