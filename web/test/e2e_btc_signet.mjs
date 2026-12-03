import { readFileSync, writeFileSync, existsSync } from "node:fs";
import * as B from "../lib/bitcoin.js";

const file = process.argv[2];
if (!file) { console.log("usage: node e2e_btc_signet.mjs <test seed file, created if missing>"); process.exit(2); }
if (!existsSync(file)) writeFileSync(file, B.hex(crypto.getRandomValues(new Uint8Array(32))), { mode: 0o600 });
const master = B.unhex(readFileSync(file, "utf8").trim());
const other = crypto.getRandomValues(new Uint8Array(32));

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const w = await B.BtcWallet.fromMaster(master, "signet");
await w.scan();
const bal = w.balance();
console.log("signet wallet balance", bal.toString(), "sats");
if (bal < 20000n) {
  console.log("fund this address with signet coins, then run again:", w.receiveAddress());
  process.exit(3);
}
const before = w.view.filter((r) => r.balance > 0n).map((r) => r.address);
const dest = (await (await B.BtcWallet.fromMaster(other, "signet", { address: async () => ({}) })).key(0, 0)).address;
const feeRate = await w.api.feeRate();
const amount = 5000n;
const plan = await w.plan(dest, amount, Math.max(1, feeRate));
console.log(`sending ${amount} sats to ${dest}, fee ${plan.fee} sats from ${plan.inputs.length} coin(s) on ${plan.touched.length} address(es), change ${plan.change}`);
const tx = await w.send(plan);
ok(/^[0-9a-f]{64}$/.test(tx.txid), `the signet network accepted the transaction: https://mempool.space/signet/tx/${tx.txid}`);
await sleep(4000);
const after = await B.BtcWallet.fromMaster(master, "signet");
await after.scan();
for (const a of plan.touched) {
  const row = after.view.find((r) => r.address === a);
  ok(row && row.balance === 0n && row.spent > 0, `address ${a} was emptied completely by the spend`);
}
const ch = plan.change && after.view.find((r) => r.address === plan.change);
ok(!plan.change || (ch && ch.balance + ch.incoming > 0n && ch.branch === 1 && ch.spent === 0), "the change landed on a fresh change address that has never spent");
ok(after.exposed().length === 0, "no coin in the wallet sits behind a public key");
ok(after.receiveAddress() !== before[0] && !plan.touched.includes(after.receiveAddress()), "the next receive address is a new one");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
