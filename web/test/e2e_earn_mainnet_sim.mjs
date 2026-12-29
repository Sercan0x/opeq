import { readFileSync } from "node:fs";
import * as E from "../lib/earn.js";
import * as T from "../lib/tokens.js";
import { Rpc, pubkey, b58encode, compileV0, unsignedTx, eq } from "../lib/solana.js";
const url = readFileSync(process.env.HOME + "/.opeq-rpc", "utf8").trim();
const rpc = new Rpc(url);
const raw = async (m, p) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p }) }); const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result; };
async function holder(mint, min, jlMint) {
  const list = await raw("getProgramAccounts", ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", { encoding: "base64", dataSlice: { offset: 32, length: 40 }, filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: b58encode(jlMint) } }] }]);
  const rows = list.map((x) => { const d = Buffer.from(x.account.data[0], "base64"); return { acc: x.pubkey, owner: pubkey(b58encode(d.subarray(0, 32))), amount: d.readBigUInt64LE(32) }; }).sort((p, q) => (q.amount > p.amount ? 1 : -1));
  for (const r of rows.slice(0, 200)) {
    if (b58encode(T.ata(r.owner, jlMint, T.TOKEN)) !== r.acc) continue;
    const oa = await raw("getAccountInfo", [b58encode(r.owner), { encoding: "base64" }]);
    if (!oa.value || oa.value.owner !== "11111111111111111111111111111111" || oa.value.lamports < min) continue;
    if (!eq(mint, T.WSOL)) { const ua = await raw("getAccountInfo", [b58encode(T.ata(r.owner, mint, T.TOKEN)), { encoding: "base64" }]); if (!ua.value || Buffer.from(ua.value.data[0], "base64").readBigUInt64LE(64) < 20_000_000n) continue; }
    return { who: r.owner, jlShares: r.amount };
  }
  throw new Error("no suitable holder among " + rows.length);
}
async function sim(label, payer, ixs, watch) {
  const bh = await rpc.blockhash();
  const { message, signers } = compileV0(payer, ixs, bh.hash || bh);
  const tx = unsignedTx(message, signers.length);
  const r = await raw("simulateTransaction", [Buffer.from(tx).toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: watch.map(b58encode) } }]);
  const v = r.value;
  const amt = (a) => { if (!a || !a.data) return null; const b = Buffer.from(a.data[0], "base64"); return b.length >= 72 ? b.readBigUInt64LE(64) : null; };
  console.log(`\n== ${label}: ${v.err ? "ERR " + JSON.stringify(v.err) : "ok"}, ${v.unitsConsumed} CU, tx ${tx.length} B`);
  if (v.err) console.log((v.logs || []).slice(-12).join("\n"));
  return { err: v.err, after: v.accounts.map((a) => ({ lamports: a ? BigInt(a.lamports) : 0n, amount: amt(a) })) };
}
for (const name of ["USDC", "SOL"]) {
  const c = await E.context(rpc, name);
  const isSol = name === "SOL";
  const { who, jlShares } = await holder(c.asset.mint, isSol ? 3_000_000_000 : 20_000_000, c.fToken);
  console.log(`${name}: price ${c.price}, holder ${b58encode(who).slice(0, 8)}… with ${jlShares} jl shares`);
  const amount = isSol ? 1_000_000_000n : 10_000_000n;
  const jl = T.ata(who, c.fToken, T.TOKEN), under = T.ata(who, c.asset.mint, T.TOKEN);
  const d = E.depositPlan(who, c, amount);
  const r1 = await sim(`deposit ${name}`, who, d.ixs, [jl, under, who]);
  if (!r1.err) console.log(`  jl shares after: ${r1.after[0].amount} (min ${d.minShares}, expected ${d.expectShares})`);
  const w = E.withdrawPlan(who, c, { amount: amount / 2n });
  const r2 = await sim(`withdraw ${name} from the holder's existing position`, who, w.ixs, [jl, under, who]);
  if (!r2.err) console.log(`  jl after: ${r2.after[0].amount} (was ${jlShares}, max burn ${w.maxShares})`);
  const rAll = await sim(`redeem the whole position ${name}`, who, E.withdrawPlan(who, c, { shares: jlShares, closeShares: true }).ixs, [jl, under, who]);
  if (!rAll.err) console.log(`  jl account after: ${rAll.after[0].lamports === 0n ? "closed, rent back" : "still open " + rAll.after[0].amount}`);
  const both = [...d.ixs, ...E.withdrawPlan(who, c, { amount: amount / 2n }).ixs];
  const r3 = await sim(`deposit then withdraw half ${name}`, who, both, [jl, under, who]);
  if (!r3.err) console.log(`  jl left: ${r3.after[0].amount}`);
  const red = [...d.ixs, ...E.withdrawPlan(who, c, { shares: d.minShares }).ixs];
  const r4 = await sim(`deposit then redeem min shares ${name}`, who, red, [jl, under, who]);
  if (!r4.err) console.log(`  jl left: ${r4.after[0].amount}`);
}
