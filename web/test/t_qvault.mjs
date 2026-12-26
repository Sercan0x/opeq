import * as QVa from "../lib/qvault.js";
import * as Q4 from "../lib/qv4.js";
import * as Q3 from "../lib/qv3.js";
import * as L from "../lib/legacy.js";
import { signTx, segwitEncode, hash160, compressed } from "../lib/bitcoin.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const master = sha256(new TextEncoder().encode("qvault test words"));
const key = BigInt("0x" + L.hex(sha256(new TextEncoder().encode("coin key")))) % (2n ** 255n);
const addr = (i) => segwitEncode("tb", 0, sha256(new TextEncoder().encode("hot" + i)).slice(0, 20));
const coinAddr = segwitEncode("tb", 0, hash160(compressed(key)));
const changeAddr = segwitEncode("tb", 0, new Uint8Array(20).fill(5));
const wallet = {
  net: "signet",
  freshMany: (branch, n) => Array.from({ length: n }, (_, i) => ({ address: addr(i) })),
  async vaultPlan(outputs, feeRate) {
    const input = { txid: "ab".repeat(32), vout: 1, value: 5_000_000n, address: coinAddr, key, branch: 0, index: 7 };
    const need = outputs.reduce((n, o) => n + o.value, 0n), fee = 3000n;
    return { inputs: [input], outputs: [...outputs, { value: input.value - need - fee, script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(5)) }], fee, change: changeAddr };
  },
  ownScripts: () => new Set([L.hex(Uint8Array.of(0, 20, ...new Uint8Array(20).fill(5)))]),
  async key() { return { key }; },
  async checked(x) { return x; },
};
const rec = await QVa.prepare(wallet, { master, firstIndex: 0, kind: "v4-unit", amount: 2_000_000n, tranches: 2, feeRate: 2, withdrawFeeRate: 2 });
ok(rec.steps.length === 2 && rec.outputs.length === 3, `vault prepared: funding ${rec.txid.slice(0, 16)}…, 2 tranches`);
const signed = signTx((await QVa.fundingPlan(wallet, rec)).inputs, (await QVa.fundingPlan(wallet, rec)).outputs);
ok(signed.txid === rec.txid, "the txid known before signing equals the signed transaction's txid");
for (const s of rec.steps) {
  const b = QVa.vaultFor(master, rec.firstIndex + s.k, rec.kind);
  const sol = Q4.solve(b, QVa.template(rec, s.k), BigInt(s.amount), { maxNonces: 500000 });
  const tx = Q4.witness(b, sol);
  ok(QVa.check(rec, master, s.k, tx), `withdrawal ${s.k + 1} solved and checked`);
  rec.solved[s.k] = QVa.hexOf(tx);
}
const kit = await QVa.seal(rec, master);
const back = await QVa.open(kit, master);
ok(back.withdrawals.length === 2 && back.withdrawals[0].hex === rec.solved[0] && back.meta.scheme === "v4", "the sealed kit opens to the same withdrawals");
let wrong = null; try { await QVa.open(kit, sha256(new TextEncoder().encode("other words"))); } catch (e) { wrong = e.message; }
ok(!!wrong, "other words cannot open the kit");
let mism = null; try { QVa.check(rec, sha256(new TextEncoder().encode("other words")), 0, L.parseTx(L.unhex(rec.solved[0]))); } catch (e) { mism = e.message; }
ok(!!mism, "a withdrawal is refused against another owner's vault");
ok(QVa.reservedOutpoints([rec]).has("ab".repeat(32) + ":1"), "the funding coins are reserved while the vault is being solved");
const crec = await QVa.prepare(wallet, { master, firstIndex: 40, kind: "v4c-unit", amount: 2_000_000n, tranches: 2, feeRate: 2, withdrawFeeRate: 2 });
for (const s of crec.steps) {
  const b = QVa.vaultFor(master, crec.firstIndex + s.k, crec.kind);
  const tx = Q4.witness(b, Q4.solve(b, QVa.template(crec, s.k), BigInt(s.amount), { maxNonces: 500000 }));
  ok(QVa.check(crec, master, s.k, tx), `cell vault withdrawal ${s.k + 1} solved and checked`);
  crec.solved[s.k] = QVa.hexOf(tx);
}
const ckit = await QVa.open(await QVa.seal(crec, master), master);
ok(ckit.withdrawals.length === 2 && ckit.withdrawals[1].hex === crec.solved[1], "a cell vault's sealed kit opens to the same withdrawals");
ok(QVa.vaultAddress(master, 40, "v4c-unit", "signet") !== QVa.vaultAddress(master, 40, "v4-unit", "signet"), "a cell vault and an older vault at the same index have different addresses");
let mainTest = null; try { await QVa.prepare({ ...wallet, net: "main" }, { master, firstIndex: 0, kind: "v4-test", amount: 2_000_000n, tranches: 1, feeRate: 2, withdrawFeeRate: 2 }); } catch (e) { mainTest = e.message; }
ok(!!mainTest, "test vaults are refused on mainnet");
const r3 = await QVa.prepare(wallet, { master, firstIndex: 4, kind: "v3-test", amount: 3_000_000n, tranches: 1, feeRate: 2, withdrawFeeRate: 2 });
const b3 = QVa.vaultFor(master, 4, "v3-test");
ok(r3.outputs[0].script === L.hex(b3.script) && QVa.schemeOf("v3-test") === "v3", "a v3 vault funds the bare v3 script");
const sol3 = Q3.solve(b3, QVa.template(r3, 0), { maxNonces: 200000, maxSubsets: 200000 });
const tx3 = Q3.witness(b3, sol3);
ok(QVa.check(r3, master, 0, tx3), "the v3 withdrawal is solved and checked");
r3.solved[0] = QVa.hexOf(tx3);
ok(r3.solved[0] === L.hex(L.serializeLegacy(tx3)) && QVa.check(r3, master, 0, L.parseTx(L.unhex(r3.solved[0]))), "the stored v3 withdrawal is plain legacy bytes and still checks after a round trip");
const kit3 = await QVa.seal(r3, master);
const back3 = await QVa.open(kit3, master);
ok(back3.meta.scheme === "v3" && back3.withdrawals[0].hex === r3.solved[0], "the v3 kit opens with scheme v3");
const bad3 = { ...tx3, outs: [{ ...tx3.outs[0], value: tx3.outs[0].value - 1n }] };
let e3 = null; try { QVa.check(r3, master, 0, bad3); } catch (e) { e3 = e.message; }
ok(!!e3, "a v3 withdrawal paying a different amount is refused");
let m3 = null; try { await QVa.prepare({ ...wallet, net: "main" }, { master, firstIndex: 0, kind: "v3-test", amount: 2_000_000n, tranches: 1, feeRate: 2, withdrawFeeRate: 2 }); } catch (e) { m3 = e.message; }
ok(!!m3, "v3 test vaults are refused on mainnet");
const part = await QVa.sealPart(master, rec, 0, rec.solved[0]);
ok(!JSON.stringify(part).includes(rec.solved[0].slice(0, 40)) && (await QVa.openPart(master, rec, 0, part)) === rec.solved[0], "a solved part is stored encrypted and opens back to the same withdrawal");
let pe = null; try { await QVa.openPart(master, rec, 1, part); } catch (e) { pe = e.message; } 
ok(!!pe, "an encrypted part does not open as another part");
const encRec = { ...rec, solved: { 0: part, 1: await QVa.sealPart(master, rec, 1, rec.solved[1]) } };
const kitE = await QVa.seal(encRec, master);
ok((await QVa.open(kitE, master)).withdrawals[1].hex === rec.solved[1], "sealing works from encrypted parts");
const live = new Map([[QVa.vaultAddress(master, 2, "v4-unit", "signet"), [{ txid: "cd".repeat(32), vout: 3, value: 700_000n, confirmed: true }]], [QVa.vaultAddress(master, 6, "v4-unit", "signet"), [{ txid: "ef".repeat(32), vout: 0, value: 400_000n, confirmed: true }]]]);
const scanW = { net: "signet", api: { address: async (a) => ({ funded: live.has(a) ? 1 : 0, spent: 0 }), coins: async (a) => ({ coins: live.get(a) || [], agreed: true, complete: true }) } };
const found = await QVa.findVaults(scanW, master, { kinds: ["v4-unit"], gap: 4 });
ok(found.length === 2 && found[0].index === 2 && found[1].index === 6 && found[0].vout === 3, "vault parts are found from the words alone, across a gap of empty indices");
const none = await QVa.findVaults(scanW, sha256(new TextEncoder().encode("other words")), { kinds: ["v4-unit"], gap: 4 });
ok(none.length === 0, "other words find nothing");
const known = await QVa.findVaults(scanW, master, { kinds: ["v4-unit"], gap: 4, known: new Set(["cd".repeat(32) + ":3"]) });
ok(known.length === 1 && known[0].index === 6, "parts the wallet already knows are skipped");
const rr = QVa.recovered({ net: "signet" }, master, found[0], addr(5), 2);
const br = QVa.vaultFor(master, 2, "v4-unit");
const solR = Q4.solve(br, QVa.template(rr, 0), 700_000n, { maxNonces: 500000 });
const txR = Q4.witness(br, solR);
ok(txR.ins[0].vout === 3 && QVa.check(rr, master, 0, txR), "a found part is solved again to a fresh address and checked against its own outpoint");
rr.solved[0] = await QVa.sealPart(master, rr, 0, QVa.hexOf(txR));
const kitR = await QVa.seal(rr, master);
ok((await QVa.open(kitR, master)).withdrawals[0].hex === QVa.hexOf(txR), "a found part seals into its own kit");
const signedRec = await QVa.signRecord(master, structuredClone(rec));
ok(await QVa.verifyRecord(master, signedRec), "a signed vault record verifies");
const forged = structuredClone(signedRec); forged.steps[1].hot = addr(9);
let fe = null; try { await QVa.verifyRecord(master, forged); } catch (e) { fe = e.message; }
ok(!!fe, "a record whose destination was changed outside the wallet is refused");
const fee2 = structuredClone(signedRec); fee2.steps[0].slice = "1000";
let fe2 = null; try { await QVa.verifyRecord(master, fee2); } catch (e) { fe2 = e.message; }
ok(!!fe2, "a record whose amounts were changed is refused");
ok((await QVa.verifyRecord(master, { ...signedRec, mac: undefined })) === false, "an unsigned older record is reported as unsigned");
const dusty = new Map([[QVa.vaultAddress(master, 1, "v4-unit", "signet"), { spent: 1, coins: [{ txid: "aa".repeat(32), vout: 0, value: 900_000n, confirmed: true }] }], [QVa.vaultAddress(master, 3, "v4-unit", "signet"), { spent: 0, coins: [{ txid: "bb".repeat(32), vout: 0, value: 5_000n, confirmed: true }] }], [QVa.vaultAddress(master, 22, "v4-unit", "signet"), { spent: 0, coins: [{ txid: "cc".repeat(32), vout: 0, value: 600_000n, confirmed: true }] }]]);
const dw = { net: "signet", api: { address: async (a) => ({ funded: dusty.has(a) ? 1 : 0, spent: dusty.has(a) ? dusty.get(a).spent : 0 }), coins: async (a) => ({ coins: dusty.has(a) ? dusty.get(a).coins : [], agreed: true, complete: true }) } };
const sc = await QVa.scanVaults(dw, master, { kinds: ["v4-unit"] });
ok(sc.found.length === 1 && sc.found[0].index === 22 && sc.skipped.length === 2 && sc.maxUsed === 22, "a reused vault address and a dust coin are skipped, a part 18 empty indices later is still found, and the highest used index is reported");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
