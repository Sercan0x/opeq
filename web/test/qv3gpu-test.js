import * as Q3 from "../lib/qv3.js";
import { V3Gpu, unrank } from "../lib/qv3gpu.js";
import { sha256 } from "../lib/sha256.js";
import { bytes32 } from "../lib/ecverify.js";
import * as S from "../lib/script.js";

const logEl = document.getElementById("log");
const lines = [];
const log = (m) => { lines.push(m); logEl.textContent = lines.join("\n"); console.log("QV3 " + m); };
const words = (b) => Array.from({ length: 8 }, (_, i) => ((b[4 * i] << 24) | (b[4 * i + 1] << 16) | (b[4 * i + 2] << 8) | b[4 * i + 3]) >>> 0).join();
const q = new URLSearchParams(location.search);

async function main() {
  console.log("QV3 compiling");
  const gpu = await V3Gpu.create();
  const info = gpu.adapter.info || {};
  log(`GPU: ${info.vendor || "?"} ${info.architecture || ""}`);
  const tpl = { version: 2, locktime: 0, ins: [{ txid: new Uint8Array(32).fill(7), vout: 0, scriptSig: new Uint8Array(0), sequence: 0, witness: [] }], outs: [{ value: 98000n, script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(3)) }] };
  const bt = Q3.build(sha256(new TextEncoder().encode("v3 gpu test")), Q3.TEST_LEVEL);
  gpu.load(bt, tpl);
  gpu.setSeq(0);
  const r0 = await gpu.run0(1000, 16, 1);
  let same0 = 0;
  for (let i = 0; i < 16; i++) {
    const { z1, z0 } = Q3.digests0(bt, Q3.withNonce(tpl, 1000 + i));
    if (Array.from(r0.dbg.subarray(16 * i, 16 * i + 8)).join() === words(bytes32(z1)) && Array.from(r0.dbg.subarray(16 * i + 8, 16 * i + 16)).join() === words(bytes32(z0))) same0++;
  }
  log(`1. component 0 digests equal to JavaScript: ${same0}/16`);
  const tx = Q3.withNonce(tpl, 5);
  let same1 = 0, n1 = 0;
  for (const used of [new Set(), new Set([3, 7, 11])]) {
    const job = gpu.component(tx, 1, used);
    for (const base of [0, job.total - 16]) {
      const r = await gpu.run1(job, base, 16, 1);
      for (let i = 0; i < 16; i++) {
        const X = unrank(base + i, job.pool, job.t);
        if (Array.from(r.dbg.subarray(8 * i, 8 * i + 8)).join() === words(bytes32(Q3.digest1(bt, tx, X)))) same1++;
        n1++;
      }
    }
  }
  log(`2. subset digests equal to JavaScript: ${same1}/${n1}`);
  const run = async (b, label) => {
    gpu.load(b, tpl);
    const t0 = performance.now();
    let stage = -1;
    const sol = await gpu.solve({ onProgress: (p) => { if (p.stage !== stage) { stage = p.stage; console.log(`QV3 ... ${label} stage ${p.stage} at ${((performance.now() - t0) / 1000).toFixed(1)} s, ${(p.tried / 1e6).toFixed(0)} M nonces, ${(p.rate / 1e6).toFixed(0)} M/s`); } } });
    const sec = (performance.now() - t0) / 1000;
    const w = Q3.witness(b, sol);
    const v = S.verifyScript(w.ins[0].scriptSig, b.script, S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT), { tx: w, index: 0 });
    log(`${label}: solved at nonce ${sol.nonce} in ${sec.toFixed(1)} s, picks ${sol.comps.map((c) => c.X.join(",")).join(" | ")}, script check: ${v.ok ? "VALID" : "INVALID " + v.error}`);
  };
  await run(bt, "3. test level");
  const lv = q.get("level");
  if (lv) await run(Q3.build(sha256(new TextEncoder().encode("v3 gpu level " + lv)), Q3.LEVELS[lv]), `4. level ${lv}`);
  log("\ndone");
  console.log("QV3 FINISHED");
}
main().catch((e) => { log("ERROR: " + (e.stack || e.message)); console.log("QV3 FINISHED"); });
