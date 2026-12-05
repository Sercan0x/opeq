import * as Q from "../lib/qsb.js";
import * as V from "../lib/qsbsolve.js";
import * as S from "../lib/script.js";
import * as L from "../lib/legacy.js";
import { sha256 } from "../lib/sha256.js";
import { big } from "../lib/ecverify.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const b = Q.build(sha256(new TextEncoder().encode("opeq quantum solver test")));
const tx = { version: 1, locktime: 0, ins: [{ txid: sha256(Uint8Array.of(7)), vout: 0, scriptSig: new Uint8Array(0), sequence: 0 }], outs: [{ value: 40000n, script: Uint8Array.of(0x00, 0x14, ...new Uint8Array(20).fill(9)) }] };
let seed = 1;
const rng = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
const easy = (h) => h[3] >= 1 && h[3] <= 12 && h[5 + h[3]] >= 1 && 6 + h[3] + h[5 + h[3]] <= 19;

const t0 = Date.now();
const pin = V.pinSearch(b, tx, 0, { pred: easy, tries: 60000 });
const pinMs = (Date.now() - t0) / pin.tries;
ok(pin && easy(pin.h), `the pinning search finds a transaction whose nonce key hashes to the target (${pin.tries} tries, ${pinMs.toFixed(1)} ms each)`);
const rounds = [];
for (let r = 0; r < 2; r++) {
  const t1 = Date.now();
  const res = V.roundSearch(b, pin.tx, 0, r, { pred: easy, tries: 60000, rng });
  ok(res && res.picks.length === b.params.rounds[r].signed + b.params.rounds[r].bonus, `round ${r + 1} finds a subset (${res.tries} tries, ${((Date.now() - t1) / res.tries).toFixed(1)} ms each)`);
  rounds.push(res);
}
const keys = { pin: pin.keyPuzzle, 0: rounds[0].keyPuzzle, 1: rounds[1].keyPuzzle };
const w = Q.witness(b, pin.tx, 0, rounds.map((x) => x.picks), (tag) => keys[tag], (vals) => { vals["pin:keyNonce"] = pin.keyNonce; rounds.forEach((x, r) => { vals[`${r}:keyNonce`] = x.keyNonce; }); });
const solved = [pin.h, rounds[0].h, rounds[1].h].map((h) => L.hex(h));
const accept = (sig, pub) => solved.includes(L.hex(sig)) && Object.values(keys).some((k) => L.hex(k) === L.hex(pub));
const spend = { ...pin.tx, ins: [{ ...pin.tx.ins[0], scriptSig: w }] };
const res = S.verifyScript(w, b.script, S.F.P2SH | S.F.NULLDUMMY, { tx: spend, index: 0, accept });
ok(res.ok, `the solved witness passes; only the three puzzle signatures are accepted by hook because the easy target is not real DER (${res.error})`);
const other = { ...spend, outs: [{ value: 39999n, script: spend.outs[0].script }] };
ok(!S.verifyScript(w, b.script, S.F.P2SH | S.F.NULLDUMMY, { tx: other, index: 0, accept }).ok, "the solved witness is useless on any other transaction");

console.log("real DER puzzle signature path");
const h0 = Uint8Array.of(0x30, 0x11, 0x02, 0x06, 1, 2, 3, 4, 5, 6, 0x02, 0x07, 1, 2, 3, 4, 5, 6, 7, 0x01);
let hr = h0.slice(); for (let k = 9; k < 20 && !V.usable(hr); k++) hr[9] = k;
ok(V.usable(hr), "a hand-made 20-byte strict DER signature is usable");
const key = V.pinKey(b, spend, 0, hr);
const csv = S.checkSig(hr, key, b.script, { tx: spend, index: 0 });
ok(csv, "a key recovered for a strict-DER puzzle signature verifies with real ECDSA in the interpreter");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
