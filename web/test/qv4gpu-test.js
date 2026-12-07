import * as Q4 from "../lib/qv4.js";
import { V4Gpu } from "../lib/qv4gpu.js";
import { sha256 } from "../lib/sha256.js";
import { bytes32 } from "../lib/ecverify.js";
import * as S from "../lib/script.js";

const logEl = document.getElementById("log");
const lines = [];
const log = (m) => { lines.push(m); logEl.textContent = lines.join("\n"); };
const words = (b) => Array.from({ length: 8 }, (_, i) => ((b[4 * i] << 24) | (b[4 * i + 1] << 16) | (b[4 * i + 2] << 8) | b[4 * i + 3]) >>> 0);

async function main() {
  const wgsl = await (await fetch("../lib/qv4.wgsl")).text();
  const gpu = await V4Gpu.create(wgsl);
  const info = gpu.adapter.info || {};
  log(`GPU: ${info.vendor || "?"} ${info.architecture || ""} ${info.description || info.device || ""}`);
  const tpl = { version: 2, locktime: 0, ins: [{ txid: new Uint8Array(32).fill(7), vout: 0, scriptSig: new Uint8Array(0), sequence: 0, witness: [] }], outs: [{ value: 98000n, script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(3)) }] };
  const amount = 100000n;
  const b = Q4.build(sha256(new TextEncoder().encode("gpu easy check")), Q4.TEST_LEVEL);
  gpu.load(b, tpl, amount);
  gpu.setSeq(0);
  const r = await gpu.run(1000, 16, 1);
  let same = 0;
  for (let i = 0; i < 16; i++) {
    const z = Q4.digests(b, Q4.withNonce(tpl, 1000 + i), amount);
    const g1 = Array.from(r.dbg.subarray(16 * i, 16 * i + 8)), g0 = Array.from(r.dbg.subarray(16 * i + 8, 16 * i + 16));
    if (g1.join() === words(bytes32(z[0])).join() && g0.join() === words(bytes32(z[1])).join()) same++;
  }
  log(`1. GPU digests equal to the JavaScript reference: ${same}/16`);
  const t0 = performance.now();
  log("2. solving a test-level withdrawal on the GPU...");
  const sol = await gpu.solve({ chunk: 65536, onProgress: (p) => { lines[lines.length - 1] = `2. solving a test-level withdrawal on the GPU... ${(p.tried / 1e6).toFixed(1)} M nonces tried`; logEl.textContent = lines.join("\n"); } });
  lines.pop();
  const tx = Q4.witness(b, sol);
  const v = S.verifyScript(new Uint8Array(0), Q4.p2wsh(b), S.CONSENSUS | S.F.WITNESS_PUBKEYTYPE | S.F.NULLFAIL, { tx, index: 0, amount, witness: tx.ins[0].witness });
  log(`2. test-level withdrawal solved on the GPU at nonce ${sol.nonce} in ${((performance.now() - t0) / 1000).toFixed(1)} s, script check: ${v.ok ? "VALID" : "INVALID " + v.error}`);
  log("3. measuring speed at level 88...");
  const b88 = Q4.build(sha256(new TextEncoder().encode("gpu rate")), Q4.LEVELS[88]);
  gpu.load(b88, tpl, amount);
  gpu.setSeq(0);
  await gpu.run(0, 4194304);
  const t1 = performance.now(); let n = 0;
  for (let base = 0; base < 64 * 4194304; base += 4194304) { await gpu.run(base, 4194304); n += 4194304; }
  const rate = n / ((performance.now() - t1) / 1000);
  lines.pop();
  const days = 2 ** 42.6 / rate / 86400;
  log(`3. speed at level 88 (measured over ${(n / 1e6).toFixed(0)} M nonces): ${(rate / 1e6).toFixed(0)} million nonces per second; an 88-bit vault would take about ${days < 1 ? (days * 24).toFixed(1) + " hours" : days.toFixed(1) + " days"} on this GPU`);
  log("\ndone");
}
main().catch((e) => log("ERROR: " + (e.stack || e.message)));
