import * as Q4 from "../lib/qv4.js";
import * as S from "../lib/script.js";
import { numEncode } from "../lib/script.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const flags = S.CONSENSUS | S.F.WITNESS_PUBKEYTYPE | S.F.NULLFAIL;
const params = { D: [59, 59, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4, test: true };
const b = Q4.build(sha256(new TextEncoder().encode("qv4 test")), params);
ok(b.script.length <= 3600 && b.ops <= 201, `witness script ${b.script.length} bytes, ${b.ops} ops`);
let refused = null; try { Q4.build(new Uint8Array(32), { ...params, test: false }); } catch (e) { refused = e.message; }
ok(!!refused, "a low-level vault is refused unless marked as a test");
const spk = Q4.p2wsh(b), amount = 100000n;
const tpl = { version: 2, locktime: 0, ins: [{ txid: new Uint8Array(32).fill(0xcd), vout: 1, scriptSig: new Uint8Array(0), sequence: 0, witness: [] }], outs: [{ value: 98000n, script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(4)) }] };
const sol = Q4.solve(b, tpl, amount, { maxNonces: 200000 });
ok(!!sol, `solved at nonce ${sol && sol.nonce}`);
const tx = Q4.witness(b, sol);
const run = (t, amt = amount) => S.verifyScript(new Uint8Array(0), spk, flags, { tx: t, index: 0, amount: amt, witness: t.ins[0].witness });
ok(run(tx).ok, "honest spend passes, including the relay key and null-fail rules");
ok(!run(tx, amount + 1n).ok, "a different input amount is refused");
for (const [name, t] of [["one sat less", { ...sol.tx, outs: [{ ...sol.tx.outs[0], value: 97999n }] }], ["other address", { ...sol.tx, outs: [{ ...sol.tx.outs[0], script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(9)) }] }], ["other locktime", { ...sol.tx, locktime: sol.tx.locktime + 1 }]]) {
  let refusedT = true; try { refusedT = !run(Q4.witness(b, { ...sol, tx: t, z: Q4.digests(b, t, amount) })).ok; } catch { refusedT = true; }
  ok(refusedT, `${name}, with the old solution and a new co-signature: refused`);
}
const swapped = { ...sol, sel: [sol.sel[1], sol.sel[0], ...sol.sel.slice(2)] };
let sw = true; try { sw = !run(Q4.witness(b, swapped)).ok; } catch { sw = true; }
ok(sw, "two positions swapped: refused");
const extra = { ...tx, ins: [{ ...tx.ins[0], witness: [new Uint8Array(0), ...tx.ins[0].witness] }] };
ok(!run(extra).ok, "an extra witness item is refused");
const base = tx.ins[0].witness.slice(0, -1), script = tx.ins[0].witness.at(-1);
const idxPos = b.witnessLabels.map((l, i) => (/^I\d/.test(l) ? i : -1)).filter((i) => i >= 0);
let seed = 99; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
let tried = 0, wrong = 0;
for (let it = 0; it < 700; it++) {
  const w = base.map((x) => x.slice()), k = it % 5;
  if (k === 0) { const p = idxPos[rnd(idxPos.length)]; const v = numEncode(BigInt(rnd(400))); if (v.join() === w[p].join()) continue; w[p] = v; }
  else if (k === 1) { const i = rnd(w.length), j = rnd(w.length); if (w[i].join() === w[j].join()) continue; [w[i], w[j]] = [w[j], w[i]]; }
  else if (k === 2) w.splice(rnd(w.length), 1);
  else if (k === 3) w.splice(rnd(w.length + 1), 0, base[rnd(base.length)].slice());
  else { const i = rnd(w.length); if (!w[i].length) continue; w[i][rnd(w[i].length)] ^= 1 << rnd(8); }
  tried++;
  if (run({ ...tx, ins: [{ ...tx.ins[0], witness: [...w, script] }] }).ok) wrong++;
}
ok(wrong === 0, `${tried} mutated witnesses (indices anywhere up to depth 400, swaps, deletions, insertions, bit flips): ${wrong} accepted`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
