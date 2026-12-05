import * as QV from "../lib/quantum.js";
import * as S from "../lib/script.js";
import * as L from "../lib/legacy.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const master = sha256(new TextEncoder().encode("opeq quantum ladder test"));
const hot = [1, 2, 3].map((i) => Uint8Array.of(0x00, 0x14, ...new Uint8Array(20).fill(i)));
const p = QV.plan({ total: 10_000_000n, tranches: 3, feeRate: 2, hotScripts: hot });
ok(p.steps.length === 3 && p.steps.every((s, i) => s.input === (i ? p.steps[i - 1].next : 10_000_000n)), "the plan chains each tranche into the next vault");
ok(p.steps.reduce((n, s) => n + s.slice + s.fee, 0n) === 10_000_000n, "slices plus fees add up to the vault total");
let seed = 7;
const rng = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
const easy = (h) => h[3] >= 1 && h[3] <= 12 && h[5 + h[3]] >= 1 && 6 + h[3] + h[5 + h[3]] <= 19;
const funding = { txid: "ab".repeat(32), vout: 0 };
const t0 = Date.now();
const chain = QV.ladder(master, 0, funding, p, { pred: easy, tries: 200000, rng });
console.log("solved 3 tranches at the easy target in", ((Date.now() - t0) / 1000).toFixed(1), "s");
const puzzleSet = new Set(chain.flatMap((c) => c.puzzles.map((h) => L.hex(h))));
const keySet = new Set(chain.flatMap((c) => Object.values(c.keys).map((k) => L.hex(k))));
const accept = (sig, pub) => puzzleSet.has(L.hex(sig)) && keySet.has(L.hex(pub));
chain.forEach((c, k) => {
  const prevScript = c.vaultScript;
  const r = S.verifyScript(c.tx.ins[0].scriptSig, prevScript, S.F.P2SH | S.F.NULLDUMMY | S.F.CHECKLOCKTIMEVERIFY | S.F.CHECKSEQUENCEVERIFY, { tx: c.tx, index: 0, accept });
  ok(r.ok, `tranche ${k + 1} spends its vault (${r.error}), ${L.serializeLegacy(c.tx).length} bytes`);
  const hotOut = c.tx.outs[k < 2 ? 1 : 0];
  ok(L.hex(hotOut.script) === L.hex(hot[k]) && hotOut.value === c.step.slice && c.tx.outs.at(-1).script[0] === 0x6a, `tranche ${k + 1} pays its slice to the user's own hot address and ends with the search nonce`);
  if (k < 2) ok(L.hex(c.tx.outs[0].script) === L.hex(chain[k + 1].vaultScript) && L.hex(L.unhex(chain[k + 1].tx.ins[0].txid ? L.hex(chain[k + 1].tx.ins[0].txid.slice().reverse()) : "")) === c.txid, `tranche ${k + 2} spends exactly the vault output tranche ${k + 1} creates`);
});
ok(new Set(chain.map((c) => L.hex(c.vaultScript))).size === 3, "every vault in the ladder has its own one-time hash keys");
const sealed = await QV.sealWithdrawals(master, chain);
const sj = JSON.stringify(sealed);
ok(!chain.some((c) => sj.includes(c.txid)) && !sj.includes(QV.rawHex(chain[0].tx).slice(200, 260)), "the stored withdrawals reveal neither transactions nor txids");
const opened = await QV.openWithdrawals(master, sealed);
ok(opened.withdrawals.length === 3 && opened.withdrawals.every((w, i) => w.hex === QV.rawHex(chain[i].tx)), "the same words open them again exactly");
let wrong = null; try { await QV.openWithdrawals(sha256(new TextEncoder().encode("other words")), sealed); } catch (e) { wrong = e.message; }
ok(wrong && /other words/.test(wrong), "other words cannot open them");
const flipped = { ...sealed, data: sealed.data.slice(0, 10) + (sealed.data[10] === "0" ? "1" : "0") + sealed.data.slice(11) };
let tamper = null; try { await QV.openWithdrawals(master, flipped); } catch (e) { tamper = e.message; }
ok(!!tamper, "a changed file is refused");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
