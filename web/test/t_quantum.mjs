import * as QV from "../lib/quantum.js";
import * as S from "../lib/script.js";
import * as L from "../lib/legacy.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const master = sha256(new TextEncoder().encode("opeq quantum vault test"));
const hot = [1, 2, 3].map((i) => Uint8Array.of(0x00, 0x14, ...new Uint8Array(20).fill(i)));
const p = QV.plan({ total: 10_000_000n, tranches: 3, feeRate: 2, hotScripts: hot });
ok(p.steps.reduce((n, s) => n + s.amount, 0n) === 10_000_000n && p.steps.every((s) => s.slice + s.fee === s.amount), "the vaults hold the whole amount and each slice is its vault minus the fee");
const outs = QV.fundingOutputs(master, 0, p);
ok(outs.length === 3 && new Set(outs.map((o) => L.hex(o.script))).size === 3 && outs.every((o) => o.script.length > 9000), "setup creates one vault per tranche, each with its own one-time hash keys");
let seed = 7;
const rng = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
const easy = (h) => h[3] >= 1 && h[3] <= 12 && h[5 + h[3]] >= 1 && 6 + h[3] + h[5 + h[3]] <= 19;
const fundingTx = { version: 2, locktime: 0, ins: [{ txid: new Uint8Array(32).fill(0xab), vout: 1, scriptSig: new Uint8Array(0), sequence: 0xfffffffd }], outs: outs };
const fundingTxid = QV.txid(fundingTx);
const t0 = Date.now();
const testAccept = (sig) => sig.length === 20;
const solved = QV.withdrawals(master, 0, fundingTx, p, { pred: easy, tries: 200000, rng, testAccept });
console.log("solved 3 withdrawals at the easy target in", ((Date.now() - t0) / 1000).toFixed(1), "s");
const puzzleSet = new Set(solved.flatMap((c) => c.puzzles.map((h) => L.hex(h))));
const keySet = new Set(solved.flatMap((c) => Object.values(c.keys).map((k) => L.hex(k))));
const accept = (sig, pub) => puzzleSet.has(L.hex(sig)) && keySet.has(L.hex(pub));
solved.forEach((c, k) => {
  const r = S.verifyScript(c.tx.ins[0].scriptSig, outs[k].script, S.F.P2SH | S.F.NULLDUMMY | S.F.CHECKLOCKTIMEVERIFY | S.F.CHECKSEQUENCEVERIFY, { tx: c.tx, index: 0, accept });
  ok(r.ok, `withdrawal ${k + 1} spends its own vault (${r.error}), ${L.serializeLegacy(c.tx).length} bytes`);
  ok(L.hex(L.unhex(fundingTxid)) === L.hex(c.tx.ins[0].txid.slice().reverse()) && c.tx.ins[0].vout === k, `withdrawal ${k + 1} spends funding output ${k}`);
  ok(L.hex(c.tx.outs[0].script) === L.hex(hot[k]) && c.tx.outs[0].value === c.step.slice && c.tx.outs.length === 2 && c.tx.outs[1].script[0] === 0x6a, `withdrawal ${k + 1} pays its slice to the user's own hot address`);
});
const other = solved[1];
const swapped = { ...other.tx, ins: [{ ...other.tx.ins[0], vout: 0 }] };
ok(!S.verifyScript(other.tx.ins[0].scriptSig, outs[0].script, S.F.P2SH | S.F.NULLDUMMY, { tx: swapped, index: 0, accept }).ok, "one vault's withdrawal cannot open another vault");
const sealed = await QV.sealWithdrawals(master, solved);
const sj = JSON.stringify(sealed);
ok(!solved.some((c) => sj.includes(c.txid)), "the stored withdrawals reveal neither transactions nor txids");
const rolled = { ...sealed, first: 1 };
let rb = null; try { await QV.openWithdrawals(master, rolled); } catch (e) { rb = e.message; }
ok(!!rb, "a file cannot be passed off as another vault's withdrawals");
const opened = await QV.openWithdrawals(master, sealed);
ok(opened.withdrawals.length === 3 && opened.withdrawals.every((w, i) => w.hex === QV.rawHex(solved[i].tx)), "the same words open them again exactly");
let wrong = null; try { await QV.openWithdrawals(sha256(new TextEncoder().encode("other words")), sealed); } catch (e) { wrong = e.message; }
ok(wrong && /other words/.test(wrong), "other words cannot open them");
const flipped = { ...sealed, data: sealed.data.slice(0, 10) + (sealed.data[10] === "0" ? "1" : "0") + sealed.data.slice(11) };
let tamper = null; try { await QV.openWithdrawals(master, flipped); } catch (e) { tamper = e.message; }
ok(!!tamper, "a changed file is refused");
const bad = (f) => { try { f(); return false; } catch { return true; } };
ok(bad(() => QV.plan({ total: 10_000_000n, tranches: 1, feeRate: 2, hotScripts: [new Uint8Array(0)] })) && bad(() => QV.plan({ total: 10_000_000n, tranches: 1, feeRate: 2, hotScripts: [Uint8Array.of(0x6a)] })) && bad(() => QV.plan({ total: 10_000_000n, tranches: 2, feeRate: 2, hotScripts: [hot[0], hot[0]] })), "empty, OP_RETURN and repeated hot addresses are refused");
ok(bad(() => QV.plan({ total: 10n ** 30n, tranches: 1, feeRate: 2, hotScripts: [hot[0]] })) && bad(() => QV.vaultSeed(master, "1")) && bad(() => QV.vaultSeed(master, -1)), "impossible amounts and vault numbers are refused");
const wrongFund = { ...fundingTx, outs: [{ ...outs[0], value: outs[0].value - 1n }, outs[1], outs[2]] };
const legacyFund = { ...fundingTx, ins: [{ ...fundingTx.ins[0], scriptSig: Uint8Array.of(0x51) }] };
ok(bad(() => QV.checkFunding(master, 0, wrongFund, p)) && bad(() => QV.checkFunding(master, 0, legacyFund, p)), "a funding transaction with a wrong amount or a non-SegWit input is refused");
ok(bad(() => QV.vault(master, 0, { n: 150, rounds: [{ signed: 8, bonus: 2 }, { signed: 7, bonus: 2 }], dummyType: 1 })), "vault settings over Bitcoin's 201-operation limit are refused");
const broken = { ...solved[0].tx, outs: [{ ...solved[0].tx.outs[0], value: solved[0].tx.outs[0].value + 1n }, solved[0].tx.outs[1]] };
ok(bad(() => QV.checkWithdrawal(broken, outs[0].script, testAccept)), "a withdrawal that breaks the script rules is caught before funding");
for (const [name, prefix] of [["uncompressed", 4], ["hybrid", null]]) {
  const kf = (k) => k.length === 65 && (prefix ? k[0] === prefix : k[0] === 6 || k[0] === 7);
  const bv = QV.vault(master, 0);
  const one = QV.solveTranche(bv, QV.template({ txid: fundingTxid, vout: 0 }, p.steps[0]), { pred: easy, tries: 400000, rng, keyFilter: kf });
  let okc = false; try { okc = QV.checkWithdrawal(one.tx, outs[0].script, testAccept); } catch {}
  const strict = S.verifyScript(one.tx.ins[0].scriptSig, outs[0].script, S.F.P2SH | S.F.NULLDUMMY | S.F.STRICTENC, { tx: one.tx, index: 0, accept: testAccept });
  ok(one && okc && (prefix ? true : !strict.ok), `a withdrawal whose three nonce keys are all ${name} passes Bitcoin's consensus rules${prefix ? "" : " (standard-policy STRICTENC alone would refuse it: " + strict.error + ")"}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
