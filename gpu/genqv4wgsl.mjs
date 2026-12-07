import { writeFileSync } from "node:fs";

import { PER, WG, compression, MATH, QUICK } from "./wgslcommon.mjs";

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

${MATH}fn digest0(L: u32) -> U {
  var st = comp(loadU(P_MID), tailBlock00(L));
  if (prm[P_BLOCKS] == 2u) { st = comp(st, tailBlock01(L)); }
  return finish(st);
}
fn digest1(L: u32) -> U {
  var st = comp(loadU(P_MID + 8u), tailBlock10(L));
  if (prm[P_BLOCKS + 1u] == 2u) { st = comp(st, tailBlock11(L)); }
  return finish(st);
}
${QUICK}@compute @workgroup_size(${WG})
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
