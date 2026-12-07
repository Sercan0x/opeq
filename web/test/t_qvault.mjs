import * as QVa from "../lib/qvault.js";
import * as Q4 from "../lib/qv4.js";
import * as L from "../lib/legacy.js";
import { signTx, segwitEncode, hash160, compressed } from "../lib/bitcoin.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const master = sha256(new TextEncoder().encode("qvault test words"));
const key = BigInt("0x" + L.hex(sha256(new TextEncoder().encode("coin key")))) % (2n ** 255n);
const addr = (i) => segwitEncode("tb", 0, sha256(new TextEncoder().encode("hot" + i)).slice(0, 20));
const coinAddr = segwitEncode("tb", 0, hash160(compressed(key)));
const wallet = {
  net: "signet",
  freshMany: (branch, n) => Array.from({ length: n }, (_, i) => ({ address: addr(i) })),
  async vaultPlan(outputs, feeRate) {
    const input = { txid: "ab".repeat(32), vout: 1, value: 5_000_000n, address: coinAddr, key, branch: 0, index: 7 };
    const need = outputs.reduce((n, o) => n + o.value, 0n), fee = 3000n;
    return { inputs: [input], outputs: [...outputs, { value: input.value - need - fee, script: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(5)) }], fee, change: "change" };
  },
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
let mainTest = null; try { await QVa.prepare({ ...wallet, net: "main" }, { master, firstIndex: 0, kind: "v4-test", amount: 2_000_000n, tranches: 1, feeRate: 2, withdrawFeeRate: 2 }); } catch (e) { mainTest = e.message; }
ok(!!mainTest, "test vaults are refused on mainnet");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
