import { spawnSync } from "node:child_process";
import * as Q from "../web/lib/qv3.js";
import * as S from "../web/lib/script.js";
import * as L from "../web/lib/legacy.js";

export function solveNative(b, tpl, { bin, threads = 16, chunk = 2 ** 32, log = console.error } = {}) {
  const run = (job) => {
    const r = spawnSync(bin, ["solve", String(threads)], { input: job, encoding: "utf8", maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error(`solver failed: ${r.stderr}`);
    return { out: r.stdout.trim(), info: r.stderr.trim() };
  };
  for (let start = 0; ; start += chunk) {
    const t0 = Date.now();
    const r0 = run(Q.job0(b, tpl, start, chunk));
    log(`component 0: ${r0.out} (${r0.info}, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (!r0.out.startsWith("HIT0")) continue;
    const nonce = Number(r0.out.split(" ")[1]);
    const tx = Q.withNonce(tpl, nonce);
    const used = new Set(), picks = [];
    let ok = true;
    for (let i = 1; i <= 3; i++) {
      const ti = Date.now();
      const ri = run(Q.jobI(b, tx, i, used));
      log(`component ${i}: ${ri.out} (${ri.info}, ${((Date.now() - ti) / 1000).toFixed(1)} s)`);
      if (!ri.out.startsWith("HITI")) { ok = false; break; }
      const X = ri.out.split(" ").slice(1).map(Number);
      X.forEach((e) => used.add(e));
      picks.push(X);
    }
    if (!ok) { log("a component had no solution at this nonce; searching on"); start = nonce + 1 - chunk; continue; }
    return Q.fromPicks(b, tpl, nonce, picks);
  }
}

export function check(b, tx) {
  const flags = S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT);
  return S.verifyScript(tx.ins[0].scriptSig, b.script, flags, { tx, index: 0 });
}
