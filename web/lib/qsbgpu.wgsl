alias F = array<u32, 8>;

@group(0) @binding(0) var<storage, read> prm: array<u32>;
@group(0) @binding(1) var<storage, read> tbl: array<u32>;
@group(0) @binding(2) var<storage, read_write> outb: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> dbg: array<u32>;

var<private> PP: F = F(0xFFFFFC2Fu, 0xFFFFFFFEu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu, 0xFFFFFFFFu);

fn adc(a: u32, b: u32, c: u32) -> vec2<u32> {
  let s = a + b;
  let c1 = select(0u, 1u, s < a);
  let s2 = s + c;
  let c2 = select(0u, 1u, s2 < s);
  return vec2<u32>(s2, c1 + c2);
}
fn sbb(a: u32, b: u32, br: u32) -> vec2<u32> {
  let d1 = a - b;
  let b1 = select(0u, 1u, a < b);
  let d2 = d1 - br;
  let b2 = select(0u, 1u, d1 < br);
  return vec2<u32>(d2, b1 + b2);
}
fn mulw(a: u32, b: u32) -> vec2<u32> {
  let a0 = a & 0xffffu; let a1 = a >> 16u; let b0 = b & 0xffffu; let b1 = b >> 16u;
  let p00 = a0 * b0; let p01 = a0 * b1; let p10 = a1 * b0; let p11 = a1 * b1;
  let t = (p00 >> 16u) + (p01 & 0xffffu) + (p10 & 0xffffu);
  return vec2<u32>((p00 & 0xffffu) | (t << 16u), p11 + (p01 >> 16u) + (p10 >> 16u) + (t >> 16u));
}
fn geqP(a: F) -> bool {
  for (var i = 7; i >= 0; i--) {
    if (a[i] > PP[i]) { return true; }
    if (a[i] < PP[i]) { return false; }
  }
  return true;
}
fn subP(a: F) -> F {
  var r: F; var br = 0u;
  for (var i = 0u; i < 8u; i++) { let d = sbb(a[i], PP[i], br); r[i] = d.x; br = d.y; }
  return r;
}
fn addC(a: F, c: u32) -> F {
  var r: F;
  var v = adc(a[0], 0x3D1u * c, 0u); r[0] = v.x;
  v = adc(a[1], c, v.y); r[1] = v.x;
  var cy = v.y;
  for (var i = 2u; i < 8u; i++) { v = adc(a[i], 0u, cy); r[i] = v.x; cy = v.y; }
  return r;
}
fn fadd(a: F, b: F) -> F {
  var r: F; var cy = 0u;
  for (var i = 0u; i < 8u; i++) { let v = adc(a[i], b[i], cy); r[i] = v.x; cy = v.y; }
  if (cy != 0u) { r = addC(r, 1u); }
  if (geqP(r)) { r = subP(r); }
  return r;
}
fn fsub(a: F, b: F) -> F {
  var r: F; var br = 0u;
  for (var i = 0u; i < 8u; i++) { let d = sbb(a[i], b[i], br); r[i] = d.x; br = d.y; }
  if (br != 0u) {
    var cy = 0u;
    for (var i = 0u; i < 8u; i++) { let v = adc(r[i], PP[i], cy); r[i] = v.x; cy = v.y; }
  }
  return r;
}
fn fmul(a: F, b: F) -> F {
  var t: array<u32, 16>;
  var c0 = 0u; var c1 = 0u; var c2 = 0u;
  for (var k = 0u; k < 15u; k++) {
    let lo = select(0u, k - 7u, k > 7u);
    let hi = select(k, 7u, k > 7u);
    for (var i = lo; i <= hi; i++) {
      let m = mulw(a[i], b[k - i]);
      let v0 = adc(c0, m.x, 0u); c0 = v0.x;
      let v1 = adc(c1, m.y, v0.y); c1 = v1.x;
      c2 = c2 + v1.y;
    }
    t[k] = c0; c0 = c1; c1 = c2; c2 = 0u;
  }
  t[15] = c0;
  var r: F;
  var cy = 0u;
  var prevHi = 0u;
  var prevH = 0u;
  for (var i = 0u; i < 8u; i++) {
    let m = mulw(t[8u + i], 977u);
    var v = adc(t[i], m.x, cy); var s = v.x; var cc = v.y;
    v = adc(s, prevHi, 0u); s = v.x; cc = cc + v.y;
    v = adc(s, prevH, 0u); s = v.x; cc = cc + v.y;
    r[i] = s; cy = cc;
    prevHi = m.y; prevH = t[8u + i];
  }
  var v8 = adc(prevHi, prevH, cy);
  let top = v8.x; let top2 = v8.y;
  let m2 = mulw(top, 977u);
  var v = adc(r[0], m2.x, 0u); r[0] = v.x;
  var cy2 = v.y;
  v = adc(r[1], m2.y, cy2); r[1] = v.x; cy2 = v.y;
  v = adc(r[1], top, 0u); r[1] = v.x; cy2 = cy2 + v.y;
  v = adc(r[1], top2 * 977u, 0u); r[1] = v.x; cy2 = cy2 + v.y;
  v = adc(r[2], top2, cy2); r[2] = v.x; cy2 = v.y;
  for (var i = 3u; i < 8u; i++) { v = adc(r[i], 0u, cy2); r[i] = v.x; cy2 = v.y; }
  if (cy2 != 0u) { r = addC(r, 1u); }
  if (geqP(r)) { r = subP(r); }
  if (geqP(r)) { r = subP(r); }
  return r;
}
fn fsqr(a: F) -> F { return fmul(a, a); }
fn fsqrn(a: F, n: u32) -> F { var r = a; for (var i = 0u; i < n; i++) { r = fmul(r, r); } return r; }
fn finv(a: F) -> F {
  let x2 = fmul(fsqr(a), a);
  let x3 = fmul(fsqr(x2), a);
  let x6 = fmul(fsqrn(x3, 3u), x3);
  let x9 = fmul(fsqrn(x6, 3u), x3);
  let x11 = fmul(fsqrn(x9, 2u), x2);
  let x22 = fmul(fsqrn(x11, 11u), x11);
  let x44 = fmul(fsqrn(x22, 22u), x22);
  let x88 = fmul(fsqrn(x44, 44u), x44);
  let x176 = fmul(fsqrn(x88, 88u), x88);
  let x220 = fmul(fsqrn(x176, 44u), x44);
  let x223 = fmul(fsqrn(x220, 3u), x3);
  var t1 = fmul(fsqrn(x223, 23u), x22);
  t1 = fmul(fsqrn(t1, 5u), a);
  t1 = fmul(fsqrn(t1, 3u), x2);
  return fmul(fsqrn(t1, 2u), a);
}

struct J { x: F, y: F, z: F }

fn madd(p: J, qx: F, qy: F) -> J {
  let z1z1 = fsqr(p.z);
  let u2 = fmul(qx, z1z1);
  let s2 = fmul(qy, fmul(p.z, z1z1));
  let h = fsub(u2, p.x);
  let hh = fsqr(h);
  let i4 = fadd(fadd(hh, hh), fadd(hh, hh));
  let jj = fmul(h, i4);
  let rr = fsub(s2, p.y);
  let r2 = fadd(rr, rr);
  let vv = fmul(p.x, i4);
  let x3 = fsub(fsub(fsqr(r2), jj), fadd(vv, vv));
  let yj = fmul(p.y, jj);
  let y3 = fsub(fmul(r2, fsub(vv, x3)), fadd(yj, yj));
  let zh = fadd(p.z, h);
  let z3 = fsub(fsub(fsqr(zh), z1z1), hh);
  return J(x3, y3, z3);
}

fn loadF(base: u32) -> F {
  var r: F;
  for (var i = 0u; i < 8u; i++) { r[i] = tbl[base + i]; }
  return r;
}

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

fn rol(x: u32, n: u32) -> u32 { return (x << n) | (x >> (32u - n)); }
var<private> RL = array<u32, 80>(0u,1u,2u,3u,4u,5u,6u,7u,8u,9u,10u,11u,12u,13u,14u,15u,7u,4u,13u,1u,10u,6u,15u,3u,12u,0u,9u,5u,2u,14u,11u,8u,3u,10u,14u,4u,9u,15u,8u,1u,2u,7u,0u,6u,13u,11u,5u,12u,1u,9u,11u,10u,0u,8u,12u,4u,13u,3u,7u,15u,14u,5u,6u,2u,4u,0u,5u,9u,7u,12u,2u,10u,14u,1u,3u,8u,11u,6u,15u,13u);
var<private> RR = array<u32, 80>(5u,14u,7u,0u,9u,2u,11u,4u,13u,6u,15u,8u,1u,10u,3u,12u,6u,11u,3u,7u,0u,13u,5u,10u,14u,15u,8u,12u,4u,9u,1u,2u,15u,5u,1u,3u,7u,14u,6u,9u,11u,8u,12u,2u,10u,0u,4u,13u,8u,6u,4u,1u,3u,11u,15u,0u,5u,12u,2u,13u,9u,7u,10u,14u,12u,15u,10u,4u,1u,5u,8u,7u,6u,2u,13u,14u,0u,3u,9u,11u);
var<private> SL = array<u32, 80>(11u,14u,15u,12u,5u,8u,7u,9u,11u,13u,14u,15u,6u,7u,9u,8u,7u,6u,8u,13u,11u,9u,7u,15u,7u,12u,15u,9u,11u,7u,13u,12u,11u,13u,6u,7u,14u,9u,13u,15u,14u,8u,13u,6u,5u,12u,7u,5u,11u,12u,14u,15u,14u,15u,9u,8u,9u,14u,5u,6u,8u,6u,5u,12u,9u,15u,5u,11u,6u,8u,13u,12u,5u,12u,13u,14u,11u,8u,5u,6u);
var<private> SR = array<u32, 80>(8u,9u,9u,11u,13u,15u,15u,5u,7u,7u,8u,11u,14u,14u,12u,6u,9u,13u,15u,7u,12u,8u,9u,11u,7u,7u,12u,7u,6u,15u,13u,11u,9u,7u,15u,11u,8u,6u,6u,14u,12u,13u,5u,14u,13u,13u,7u,5u,15u,5u,8u,11u,14u,14u,6u,14u,6u,9u,12u,9u,12u,5u,15u,8u,8u,5u,12u,9u,12u,5u,14u,6u,8u,13u,6u,5u,15u,13u,11u,11u);
var<private> KL = array<u32, 5>(0x00000000u, 0x5a827999u, 0x6ed9eba1u, 0x8f1bbcdcu, 0xa953fd4eu);
var<private> KR = array<u32, 5>(0x50a28be6u, 0x5c4dd124u, 0x6d703ef3u, 0x7a6d76e9u, 0x00000000u);
fn rf(j: u32, x: u32, y: u32, z: u32) -> u32 {
  if (j < 16u) { return x ^ y ^ z; }
  if (j < 32u) { return (x & y) | (~x & z); }
  if (j < 48u) { return (x | ~y) ^ z; }
  if (j < 64u) { return (x & z) | (y & ~z); }
  return x ^ (y | ~z);
}
fn ripemd(X: array<u32, 16>) -> array<u32, 5> {
  var al = 0x67452301u; var bl = 0xefcdab89u; var cl = 0x98badcfeu; var dl = 0x10325476u; var el = 0xc3d2e1f0u;
  var ar = al; var br = bl; var cr = cl; var dr = dl; var er = el;
  for (var j = 0u; j < 80u; j++) {
    let q = j / 16u;
    var t = rol(al + rf(j, bl, cl, dl) + X[RL[j]] + KL[q], SL[j]) + el;
    al = el; el = dl; dl = rol(cl, 10u); cl = bl; bl = t;
    t = rol(ar + rf(79u - j, br, cr, dr) + X[RR[j]] + KR[q], SR[j]) + er;
    ar = er; er = dr; dr = rol(cr, 10u); cr = br; br = t;
  }
  let t = 0xefcdab89u + cl + dr;
  return array<u32, 5>(t, 0x98badcfeu + dl + er, 0x10325476u + el + ar, 0xc3d2e1f0u + al + br, 0x67452301u + bl + cr);
}

fn hbyte(h: array<u32, 5>, k: u32) -> u32 { return (h[k / 4u] >> (8u * (k % 4u))) & 255u; }

fn isDer(h: array<u32, 5>) -> bool {
  if (hbyte(h, 0u) != 0x30u || hbyte(h, 1u) != 17u || hbyte(h, 2u) != 2u) { return false; }
  let lenR = hbyte(h, 3u);
  if (lenR == 0u || 5u + lenR >= 20u) { return false; }
  let lenS = hbyte(h, 5u + lenR);
  if (lenR + lenS + 7u != 20u) { return false; }
  if (hbyte(h, 4u + lenR) != 2u || lenS == 0u) { return false; }
  if ((hbyte(h, 4u) & 0x80u) != 0u) { return false; }
  if (lenR > 1u && hbyte(h, 4u) == 0u && (hbyte(h, 5u) & 0x80u) == 0u) { return false; }
  if ((hbyte(h, 6u + lenR) & 0x80u) != 0u) { return false; }
  if (lenS > 1u && hbyte(h, 6u + lenR) == 0u && (hbyte(h, 7u + lenR) & 0x80u) == 0u) { return false; }
  return true;
}
fn isEasy(h: array<u32, 5>) -> bool {
  return (hbyte(h, 0u) & 0xf0u) == 0x30u;
}

const TBL_A = 16384u;

@compute @workgroup_size(64)
fn pin(@builtin(global_invocation_id) gid: vec3<u32>) {
  let count = prm[44];
  let idx = gid.x;
  if (idx >= count) { return; }
  let nlo = prm[43] + idx;
  let nhi = prm[42];
  let off = prm[41];
  let nblk = prm[40];
  var tail: array<u32, 32>;
  for (var i = 0u; i < 32u; i++) { tail[i] = prm[8u + i]; }
  for (var k = 0u; k < 8u; k++) {
    var v = 0u;
    if (k < 4u) { v = (nlo >> (8u * k)) & 255u; } else { v = (nhi >> (8u * (k - 4u))) & 255u; }
    let p = off + k;
    let sh = 24u - 8u * (p % 4u);
    tail[p / 4u] = (tail[p / 4u] & ~(255u << sh)) | (v << sh);
  }
  var st = array<u32, 8>(prm[0], prm[1], prm[2], prm[3], prm[4], prm[5], prm[6], prm[7]);
  for (var b = 0u; b < nblk; b++) {
    var blk: array<u32, 16>;
    for (var i = 0u; i < 16u; i++) { blk[i] = tail[b * 16u + i]; }
    st = shaBlock(st, blk);
  }
  var blk2: array<u32, 16>;
  for (var i = 0u; i < 8u; i++) { blk2[i] = st[i]; }
  blk2[8] = 0x80000000u; blk2[15] = 256u;
  let z = shaBlock(array<u32, 8>(0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u), blk2);
  var acc: J;
  var started = false;
  for (var j = 0u; j < 64u; j++) {
    let limb = z[7u - (j / 8u)];
    let d = (limb >> (4u * (j % 8u))) & 15u;
    if (d == 0u) { continue; }
    let base = (j * 16u + d) * 16u;
    let qx = loadF(base); let qy = loadF(base + 8u);
    if (!started) { acc = J(qx, qy, F(1u, 0u, 0u, 0u, 0u, 0u, 0u, 0u)); started = true; }
    else { acc = madd(acc, qx, qy); }
  }
  let nc = prm[45];
  var pts: array<J, 4>;
  for (var c = 0u; c < 4u; c++) {
    if (c < nc) { pts[c] = madd(acc, loadF(TBL_A + c * 16u), loadF(TBL_A + c * 16u + 8u)); }
    else { pts[c] = J(acc.x, acc.y, F(1u, 0u, 0u, 0u, 0u, 0u, 0u, 0u)); }
  }
  var pre: array<F, 4>;
  pre[0] = pts[0].z;
  for (var c = 1u; c < 4u; c++) { pre[c] = fmul(pre[c - 1u], pts[c].z); }
  var inv = finv(pre[3]);
  var zi: array<F, 4>;
  for (var cc = 3; cc >= 1; cc--) {
    let c = u32(cc);
    zi[c] = fmul(inv, pre[c - 1u]);
    inv = fmul(inv, pts[c].z);
  }
  zi[0] = inv;
  let easy = prm[46] == 1u;
  for (var c = 0u; c < nc; c++) {
    let zi2 = fsqr(zi[c]);
    let x = fmul(pts[c].x, zi2);
    let y = fmul(pts[c].y, fmul(zi2, zi[c]));
    var X: array<u32, 16>;
    var bytes: array<u32, 64>;
    bytes[0] = 2u + (y[0] & 1u);
    for (var k = 0u; k < 32u; k++) { bytes[1u + k] = (x[7u - k / 4u] >> (24u - 8u * (k % 4u))) & 255u; }
    bytes[33] = 0x80u;
    for (var w = 0u; w < 16u; w++) { X[w] = bytes[4u * w] | (bytes[4u * w + 1u] << 8u) | (bytes[4u * w + 2u] << 16u) | (bytes[4u * w + 3u] << 24u); }
    X[14] = 264u; X[15] = 0u;
    let h = ripemd(X);
    if (prm[47] == 1u && idx < 64u) {
      for (var k = 0u; k < 5u; k++) { dbg[(idx * 4u + c) * 5u + k] = h[k]; }
    }
    let hit = select(isDer(h), isEasy(h), easy);
    if (hit) {
      let slot = atomicAdd(&outb[0], 1u);
      if (slot < 4096u) { atomicStore(&outb[1u + 2u * slot], nlo); atomicStore(&outb[2u + 2u * slot], c); }
    }
  }
}
