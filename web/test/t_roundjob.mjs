import * as Q from "../lib/qsb.js";
import * as QV from "../lib/quantum.js";
import { roundJob, roundPreimage, unrank, binom } from "../lib/qsbgpu.js";
import { scriptCodeFor, roundSigs, SIGHASH_ALL } from "../lib/qsb.js";
import { serializeLegacy } from "../lib/legacy.js";
import { Sha256, sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const hex = (b) => Buffer.from(b).toString("hex");
const b = Q.build(sha256(new TextEncoder().encode("opeq quantum gpu test")));
const tx = QV.template({ txid: "cd".repeat(32), vout: 0 }, { slice: 50000n, hot: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(3)) });
for (let r = 0; r < 2; r++) {
  const job = roundJob(b, tx, 0, r);
  let same = 0;
  for (const rank of [0n, 1n, 12345678901n, job.space - 1n, job.space / 2n]) {
    const picks = unrank(rank, 150, 9).map((pos) => 149 - pos);
    const code = scriptCodeFor(b.script, roundSigs(b, r, picks));
    const body = serializeLegacy({ ...tx, ins: [{ ...tx.ins[0], scriptSig: code }] });
    const full = new Uint8Array(body.length + 4); full.set(body); full[body.length] = SIGHASH_ALL;
    const tailPart = roundPreimage(job, picks);
    const st = new Sha256(); st.H.set(Int32Array.from(job.midstate)); st.total = full.length - tailPart.length;
    st.update(tailPart);
    if (hex(st.digest()) === hex(new Sha256().update(full).digest()) && st.total === job.total) same++;
  }
  ok(same === 5, `round ${r + 1}: the GPU job rebuilds the exact sighash preimage for any subset (${same}/5), ${job.rest.length + job.head.length + 10 * 141} bytes hashed per try`);
}
const u = unrank(binom(150, 9) - 1n, 150, 9);
ok(u.join() === [149, 148, 147, 146, 145, 144, 143, 142, 141].join() && unrank(0n, 150, 9).join() === [8, 7, 6, 5, 4, 3, 2, 1, 0].join(), "subset ranks cover the whole space");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
