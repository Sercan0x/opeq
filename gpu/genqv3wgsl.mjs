import { writeFileSync } from "node:fs";
import { compression, MATH, QUICK } from "./wgslcommon.mjs";

const WG3 = 64;

const body = `@group(0) @binding(0) var<storage, read> prm: array<u32>;
@group(0) @binding(1) var<storage, read> cand: array<u32>;
@group(0) @binding(2) var<storage, read_write> outb: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> dbg: array<u32>;
@group(0) @binding(4) var<storage, read> bmp: array<u32>;

alias U = array<u32, 8>;

const P_NS = 0u;
const P_TS = 1u;
const P_MS = 2u;
const P_AT = 3u;
const P_T = 4u;
const P_POOL = 5u;
const P_NPOOL = 6u;
const P_BINOM = 7u;
const P_BASE = 8u;
const P_COUNT = 9u;
const P_NCAND = 10u;
const P_MODE = 11u;
const P_Z0 = 16u;
const P_LO = 24u;
const P_HI = 32u;
const NONE = 0xFFFFFFFFu;

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }

${compression()}

${MATH}
${QUICK}
fn srcByte(s: u32) -> u32 { return (prm[prm[P_TS] + (s >> 2u)] >> (24u - 8u * (s & 3u))) & 255u; }
fn srcWord(s: u32) -> u32 {
  let a = s & 3u;
  let w1 = prm[prm[P_TS] + (s >> 2u)];
  if (a == 0u) { return w1; }
  let w2 = prm[prm[P_TS] + (s >> 2u) + 1u];
  return (w1 << (8u * a)) | (w2 >> (32u - 8u * a));
}
fn shiftAt(o: u32, d0: u32, d1: u32, d2: u32, d3: u32, d4: u32) -> u32 {
  return 10u * (select(0u, 1u, o >= d0) + select(0u, 1u, o >= d1) + select(0u, 1u, o >= d2) + select(0u, 1u, o >= d3) + select(0u, 1u, o >= d4));
}
fn outByte(o: u32, L: u32, padEnd: u32, d0: u32, d1: u32, d2: u32, d3: u32, d4: u32) -> u32 {
  if (o < L) { return srcByte(o + shiftAt(o, d0, d1, d2, d3, d4)); }
  if (o == L) { return 0x80u; }
  let bits = 8u * L;
  if (o + 4u >= padEnd) { return (bits >> (8u * (padEnd - 1u - o))) & 255u; }
  return 0u;
}
fn outWord(o: u32, L: u32, padEnd: u32, d0: u32, d1: u32, d2: u32, d3: u32, d4: u32) -> u32 {
  if (o + 3u < L) {
    let s0 = shiftAt(o, d0, d1, d2, d3, d4);
    if (s0 == shiftAt(o + 3u, d0, d1, d2, d3, d4)) { return srcWord(o + s0); }
  }
  return (outByte(o, L, padEnd, d0, d1, d2, d3, d4) << 24u) | (outByte(o + 1u, L, padEnd, d0, d1, d2, d3, d4) << 16u) | (outByte(o + 2u, L, padEnd, d0, d1, d2, d3, d4) << 8u) | outByte(o + 3u, L, padEnd, d0, d1, d2, d3, d4);
}
fn binom(n: u32, k: u32) -> u32 { return prm[prm[P_BINOM] + n * 6u + k]; }

fn subsetDigest(r: u32) -> U {
  let t = prm[P_T];
  let np = prm[P_NPOOL];
  var e: array<u32, 5>;
  var rem = r;
  var hiN = np;
  for (var j = 0u; j < 5u; j++) { e[j] = NONE; }
  for (var q = 0u; q < t; q++) {
    let k = t - q;
    var c = k - 1u;
    var lo2 = k - 1u; var hi2 = hiN - 1u;
    loop { if (lo2 >= hi2) { break; } let m = (lo2 + hi2 + 1u) >> 1u; if (binom(m, k) <= rem) { lo2 = m; } else { hi2 = m - 1u; } }
    c = lo2;
    rem = rem - binom(c, k);
    hiN = c;
    e[q] = prm[prm[P_POOL] + (np - 1u - c)];
  }
  for (var a = 1u; a < 5u; a++) { var b = a; loop { if (b == 0u || e[b - 1u] <= e[b]) { break; } let x = e[b]; e[b] = e[b - 1u]; e[b - 1u] = x; b = b - 1u; } }
  let at = prm[P_AT];
  let d0 = select(NONE, at + 31u * e[0], e[0] != NONE);
  let d1 = select(NONE, at + 31u * e[1] - 10u, e[1] != NONE);
  let d2 = select(NONE, at + 31u * e[2] - 20u, e[2] != NONE);
  let d3 = select(NONE, at + 31u * e[3] - 30u, e[3] != NONE);
  let d4 = select(NONE, at + 31u * e[4] - 40u, e[4] != NONE);
  let L = prm[P_NS] - 10u * t;
  let padEnd = ((L + 9u + 63u) / 64u) * 64u;
  var blk = d0 / 64u;
  var st = loadU(prm[P_MS] + 8u * blk);
  loop {
    let o = 64u * blk;
    if (o >= padEnd) { break; }
    var m: array<u32, 16>;
    for (var w = 0u; w < 16u; w++) { m[w] = outWord(o + 4u * w, L, padEnd, d0, d1, d2, d3, d4); }
    st = comp(st, m);
    blk = blk + 1u;
  }
  return finish(st);
}

@compute @workgroup_size(${WG3})
fn search(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= prm[P_COUNT]) { return; }
  let r = prm[P_BASE] + i;
  let z1 = subsetDigest(r);
  let z0 = loadU(P_Z0);
  if (prm[P_MODE] == 1u && i < 16u) { for (var k = 0u; k < 8u; k++) { dbg[i * 8u + k] = z1[k]; } }
  if (quick(z0, z1) && predicate(z0, z1)) {
    let s = atomicAdd(&outb[0], 1u);
    if (s < 4095u) { atomicStore(&outb[1u + s], r); }
  }
}
`;
const root = new URL("../web/lib/", import.meta.url);
writeFileSync(new URL("qv3.wgsl", root), body);
writeFileSync(new URL("qv3wgsl.js", root), `export default ${JSON.stringify(body)};\nexport const WG3 = ${WG3};\n`);
console.log("wrote", body.length, "chars");
