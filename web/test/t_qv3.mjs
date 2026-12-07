import * as Q from "../lib/qv3.js";
import * as S from "../lib/script.js";
import * as L from "../lib/legacy.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const flags = S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT);
const run = (b, t) => S.verifyScript(t.ins[0].scriptSig, b.script, flags, { tx: t, index: 0 });
const params = { D: [58, 58, 58, 58], t: [3, 3, 3], K: 60, N: [6, 6, 6, 6] };
const b = Q.build(sha256(new TextEncoder().encode("qv3 test")), params);
ok(b.script.length <= 10000 && b.ops <= 201, `script within limits: ${b.script.length} bytes, ${b.ops} ops`);
const tpl = { version: 2, locktime: 0, ins: [{ txid: new Uint8Array(32).fill(0xab), vout: 0, scriptSig: new Uint8Array(0), sequence: 0 }], outs: [{ value: 90000n, script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(3)) }] };
const sol = Q.solve(b, tpl, { maxNonces: 200000 });
ok(!!sol, `solved at nonce ${sol && sol.nonce}`);
const tx = Q.witness(b, sol);
const r = run(b, tx);
ok(r.ok, `honest spend passes the consensus rules (${r.error})`);
for (const [name, t] of [["one sat less", { ...sol.tx, outs: [{ ...sol.tx.outs[0], value: 89999n }] }], ["other address", { ...sol.tx, outs: [{ ...sol.tx.outs[0], script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(9)) }] }], ["other locktime", { ...sol.tx, locktime: sol.tx.locktime + 1 }]]) {
  ok(!run(b, Q.witness(b, { ...sol, tx: t })).ok, `${name}, with the co-signature signed again: refused`);
}
const swapped = { ...sol, comps: [sol.comps[1], sol.comps[0], sol.comps[2]] };
let threw = false; try { ok(!run(b, Q.witness(b, swapped)).ok, "components swapped: refused"); } catch { threw = true; ok(true, "components swapped: cannot even be assembled"); }
const sigs = (t) => { const o = L.scriptOps(t.ins[0].scriptSig).ops; return o.map((x) => x.data); };
const items = sigs(tx);
const extra = { ...tx, ins: [{ ...tx.ins[0], scriptSig: Uint8Array.from([...tx.ins[0].scriptSig, 0x51]) }] };
ok(!run(b, extra).ok, `an extra witness item is refused (${items.length} items expected)`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
