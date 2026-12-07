import { spawnSync } from "node:child_process";
import * as Q4 from "../web/lib/qv4.js";

const SEQ = 536870912;

export function solveNativeV4(b, tpl, amount, { bin, threads = 16, log = console.error, startNonce = 0 } = {}) {
  let rejected = 0;
  for (let nonce = startNonce; ;) {
    const seq = Math.floor(nonce / SEQ), off = nonce % SEQ;
    const t0 = Date.now();
    const r = spawnSync(bin, ["solve", String(threads)], { input: Q4.jobV4(b, tpl, amount, seq, off, SEQ - off), encoding: "utf8", maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error(`solver failed: ${r.stderr}`);
    const out = r.stdout.trim();
    log(`sequence ${seq}: ${out} (${r.stderr.trim()}, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (!out.startsWith("HIT4")) { nonce = (seq + 1) * SEQ; continue; }
    const found = seq * SEQ + Number(out.split(" ")[1]);
    const sol = Q4.fromNonce(b, tpl, amount, found);
    if (sol) return { ...sol, rejected };
    rejected++;
    nonce = found + 1;
  }
}
