import { writeFileSync } from "node:fs";

const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
const PER = 4, WG = 128;
const hx = (v) => `0x${(v >>> 0).toString(16).padStart(8, "0")}u`;

function compression() {
  const L = [];
  L.push("fn comp(s: U, m: array<u32, 16>) -> U {");
  L.push("  var a = s[0]; var b = s[1]; var c = s[2]; var d = s[3]; var e = s[4]; var f = s[5]; var g = s[6]; var h = s[7];");
  L.push("  " + Array.from({ length: 16 }, (_, i) => `var w${i} = m[${i}];`).join(" "));
  for (let i = 0; i < 64; i++) {
    const j = i % 16;
    if (i >= 16) L.push(`  w${j} = w${j} + (rotr(w${(i - 15) % 16}, 7u) ^ rotr(w${(i - 15) % 16}, 18u) ^ (w${(i - 15) % 16} >> 3u)) + w${(i - 7) % 16} + (rotr(w${(i - 2) % 16}, 17u) ^ rotr(w${(i - 2) % 16}, 19u) ^ (w${(i - 2) % 16} >> 10u));`);
    L.push(`  { let t1 = h + (rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u)) + ((e & f) ^ (~e & g)) + ${hx(K[i])} + w${j}; let t2 = (rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u)) + ((a & b) | (c & (a | b))); h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }`);
  }
  L.push("  return U(s[0] + a, s[1] + b, s[2] + c, s[3] + d, s[4] + e, s[5] + f, s[6] + g, s[7] + h);");
  L.push("}");
  return L.join("\n");
}

function blockLoad(k, blk) {
  const L = [];
  L.push(`fn tailBlock${k}${blk}(L: u32) -> array<u32, 16> {`);
  L.push(`  let gw = prm[P_LOCK + ${k}u] >> 2u; let sh = 8u * (prm[P_LOCK + ${k}u] & 3u);`);
  L.push("  let hi = L >> sh; let lo = select(0u, L << (32u - sh), sh != 0u);");
  L.push("  return array<u32, 16>(" + Array.from({ length: 16 }, (_, i) => {
    const g = 16 * blk + i;
    return `prm[P_TAIL + ${32 * k + g}u] | select(0u, hi, gw == ${g}u) | select(0u, lo, gw + 1u == ${g}u)`;
  }).join(",\n    ") + ");");
  L.push("}");
  return L.join("\n");
}

const body = `@group(0) @binding(0) var<storage, read> prm: array<u32>;
@group(0) @binding(1) var<storage, read> cand: array<u32>;
@group(0) @binding(2) var<storage, read_write> outb: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> dbg: array<u32>;
@group(0) @binding(4) var<storage, read> bmp: array<u32>;

alias U = array<u32, 8>;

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
const PER = ${PER}u;

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }

${compression()}

${[0, 1].map((k) => [0, 1].map((b) => blockLoad(k, b)).join("\n\n")).join("\n\n")}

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
  if (cmpU(a, b) >= 0) { return subU(a, b); }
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
fn finish(st: U) -> U {
  let o = comp(U(0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au, 0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u),
    array<u32, 16>(st[0], st[1], st[2], st[3], st[4], st[5], st[6], st[7], 0x80000000u, 0u, 0u, 0u, 0u, 0u, 0u, 256u));
  return modq(o);
}
fn digest0(L: u32) -> U {
  var st = comp(loadU(P_MID), tailBlock00(L));
  if (prm[P_BLOCKS] == 2u) { st = comp(st, tailBlock01(L)); }
  return finish(st);
}
fn digest1(L: u32) -> U {
  var st = comp(loadU(P_MID + 8u), tailBlock10(L));
  if (prm[P_BLOCKS + 1u] == 2u) { st = comp(st, tailBlock11(L)); }
  return finish(st);
}
fn quick(z0: U, z1: U) -> bool {
  let t = z0[0] - z1[0];
  let b = (t + t) >> 12u;
  return (bmp[b >> 5u] & (1u << (b & 31u))) != 0u;
}
fn bswap(x: u32) -> u32 { return (x << 24u) | ((x & 0xff00u) << 8u) | ((x >> 8u) & 0xff00u) | (x >> 24u); }

@compute @workgroup_size(${WG})
fn search(@builtin(global_invocation_id) gid: vec3<u32>) {
  for (var t = 0u; t < PER; t++) {
    let i = gid.x * PER + t;
    if (i >= prm[P_COUNT]) { return; }
    let L = bswap(500000000u + prm[P_BASE] + i);
    let z1 = digest0(L);
    let z0 = digest1(L);
    if (prm[P_MODE] == 1u && i < 16u) { for (var k = 0u; k < 8u; k++) { dbg[i * 16u + k] = z1[k]; dbg[i * 16u + 8u + k] = z0[k]; } }
    if (quick(z0, z1) && predicate(z0, z1)) {
      let s = atomicAdd(&outb[0], 1u);
      if (s < 4095u) { atomicStore(&outb[1u + s], prm[P_BASE] + i); }
    }
  }
}
`;
const root = new URL("../web/lib/", import.meta.url);
writeFileSync(new URL("qv4.wgsl", root), body);
writeFileSync(new URL("qv4wgsl.js", root), `export default ${JSON.stringify(body)};\n`);
console.log("wrote", body.length, "chars");
