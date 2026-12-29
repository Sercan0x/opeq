import * as E from "../lib/earn.js";
import * as T from "../lib/tokens.js";
import { pubkey, b58encode, eq, u64, concat } from "../lib/solana.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const throws = (fn, re, m) => { try { fn(); ok(false, m); } catch (e) { ok(re.test(e.message), `${m} (${e.message})`); } };
const rejects = async (p, re, m) => { try { await p; ok(false, m); } catch (e) { ok(re.test(e.message), `${m} (${e.message})`); } };

const LIVE = {
  USDC: { lending: "2vVYHYM8VYnvZqQWpTJSj8o8DBf1wM8pVs3bsTgYZiqJ", admin: "5nmGjA4s7ATzpBQXC5RNceRpaJ7pYw2wKsNBWyuSAZV6", reserve: "94vK29npVbyRHXH63rRcTiSr26SFhrQTzbpNJuhQEDu", supply: "Hf9gtkM4dpVBahVSzEXSVCAPpKzBsBcns3s8As3z77oF", rateModel: "5pjzT5dFTsXcwixoab1QDLvZQvpYJxJeBphkyfHGn688", vault: "BmkUoKMFYBxNSzWXyUjyMJjMAaVz4d8ZnxwwmhDCUXFB", liquidity: "7s1da8DduuBFqGra5bJBjpnvL5E9mGzCuMk1Qkh4or2Z", rewards: "5xSPBiD3TibamAnwHDhZABdB4z4F9dcj5PnbteroBTTd" },
  SOL: { lending: "BeAqbxfrcXmzEYT2Ra62oW2MqkuFDHaCtps47Mzg6Zj3", reserve: "4Y66HtUEqbbbpZdENGtFdVhUMS3tnagffn3M4do59Nfy", supply: "4SkEYxmiRgQ4VYyvh9VB4k39M49BpqazyzDUFDzJhXQm", rateModel: "Acvyi9HBGmqh3Exe1N4PjBVyY8fokq2AdC6fSLqV6KSo", vault: "5JP5zgYCb9W37QQLgAHRHuinFLrKt87akDY1CgZoTPzr", rewards: "CkeQGDRsgMZcCaU8cZEdC2aFAohia4jLzL36RaLcUDsR" },
};
for (const name of ["USDC", "SOL"]) {
  const ad = E.addresses(name);
  ok(Object.entries(LIVE[name]).filter(([k]) => k !== "rewards").every(([k, v]) => b58encode(ad[k]) === v), `${name}: every account derived from the program seeds equals the live mainnet account`);
}

const disc = (n) => [...sha256(new TextEncoder().encode(`global:${n}`)).slice(0, 8)];
const wallet = pubkey("6A1GbsHgPfWjNJjQXzgZ6nxXZW1RJc9fBqVdURyh5Eb1");
const price = 1074761807069n;
const ctxOf = (name) => ({ ...E.addresses(name), price, rewards: pubkey(LIVE[name].rewards) });
const usdc = ctxOf("USDC"), solc = ctxOf("SOL");

const d = E.depositPlan(wallet, usdc, 10000000n);
const dix = d.ixs.at(-1);
ok(d.ixs.length === 2 && eq(d.ixs[0][0], T.ATA_PROG) && eq(d.ixs[0][1][1][0], T.ata(wallet, usdc.fToken)), "USDC deposit: create the wallet's jlUSDC account, then deposit");
ok(eq(dix[0], E.LENDING) && JSON.stringify([...dix[2].slice(0, 8)]) === JSON.stringify(disc("deposit_with_min_amount_out")) && dix[2].length === 24, "deposit uses deposit_with_min_amount_out with two u64 arguments");
ok(dix[1].length === 17 && dix[1].filter((m) => m[1]).length === 1 && eq(dix[1][0][0], wallet), "deposit: 17 accounts and the wallet is the only signer");
ok(eq(dix[1][1][0], T.ata(wallet, usdc.asset.mint)) && eq(dix[1][2][0], T.ata(wallet, usdc.fToken)), "deposit takes from the wallet's USDC account and pays jlUSDC to the wallet's own account");
const readU = (b, o) => new DataView(b.buffer, b.byteOffset + o, 8).getBigUint64(0, true);
ok(readU(dix[2], 8) === 10000000n && d.expectShares === (10000000n * 1000000000000n) / price && readU(dix[2], 16) === d.minShares && d.minShares === (d.expectShares * 9950n) / 10000n, "deposit amount and the 0.5% share floor are encoded");

const s = E.depositPlan(wallet, solc, 2000000000n);
const progs = s.ixs.map((i) => b58encode(i[0]));
ok(s.ixs.length === 6 && progs[1] === b58encode(new Uint8Array(32)) && s.ixs[2][2][0] === 17 && s.ixs.at(-1)[2][0] === 9, "SOL deposit: wrap into the wallet's own wSOL account, sync, deposit, close it back to SOL");
ok(eq(s.ixs[1][1][1][0], T.ata(wallet, T.WSOL)) && eq(s.ixs.at(-1)[1][1][0], wallet), "SOL is wrapped from and unwrapped back to this wallet only");

const w = E.withdrawPlan(wallet, usdc, { amount: 5000000n });
const wix = w.ixs[1];
ok(JSON.stringify([...wix[2].slice(0, 8)]) === JSON.stringify(disc("withdraw_with_max_shares_burn")) && wix[1].length === 18, "partial withdraw uses withdraw_with_max_shares_burn with 18 accounts");
ok(readU(wix[2], 16) === (5000000n * 1000000000000n) / price + 2n, "it burns at most the shares the amount is worth, plus rounding");
ok(eq(wix[1][1][0], T.ata(wallet, usdc.fToken)) && eq(wix[1][2][0], T.ata(wallet, usdc.asset.mint)) && eq(wix[1][11][0], E.LENDING), "it burns from and pays to the wallet's own accounts, with no claim account");
const r = E.withdrawPlan(wallet, solc, { shares: 1000000000n });
ok(JSON.stringify([...r.ixs[1][2].slice(0, 8)]) === JSON.stringify(disc("redeem_with_min_amount_out")) && readU(r.ixs[1][2], 16) === r.minOut && r.ixs.at(-1)[2][0] === 9, "withdraw all redeems every share with a 0.5% floor and unwraps SOL");
throws(() => E.depositPlan(wallet, usdc, 0n), /amount/, "a zero deposit is refused");
throws(() => E.withdrawPlan(wallet, usdc, { shares: 0n }), /nothing/, "withdrawing no shares is refused");
throws(() => E.addresses("BONK"), /unknown/, "an asset outside the list is refused");

const lendingData = (over = {}) => {
  const b = new Uint8Array(196);
  b.set([135, 199, 82, 16, 249, 131, 182, 241], 0);
  b.set(over.mint || usdc.asset.mint, 8); b.set(over.fToken || usdc.fToken, 40); b[74] = over.decimals ?? 6;
  b.set(pubkey(LIVE.USDC.rewards), 75); b.set(u64(over.price ?? price), 115);
  b.set(over.reserve || usdc.reserve, 131); b.set(over.supply || usdc.supply, 163);
  return b;
};
const mockRpc = (lend, rewardsOwner = E.REWARDS, tableAcc = null) => ({
  account: async (k) => {
    if (eq(k, usdc.lending)) return lend;
    if (eq(k, pubkey(LIVE.USDC.rewards)) || eq(k, pubkey(LIVE.SOL.rewards))) return { owner: rewardsOwner, data: new Uint8Array(0) };
    if (tableAcc && E.TABLE && eq(k, E.TABLE)) return tableAcc;
    return null;
  },
});
const c0 = await E.context(mockRpc({ owner: E.LENDING, data: lendingData() }), "USDC");
ok(c0.price === price && eq(c0.rewards, pubkey(LIVE.USDC.rewards)), "context reads the exchange price and the rewards account from the lending account");
await rejects(E.context(mockRpc({ owner: T.TOKEN, data: lendingData() }), "USDC"), /not found/, "a lending account owned by another program is refused");
await rejects(E.context(mockRpc({ owner: E.LENDING, data: lendingData({ reserve: T.WSOL }) }), "USDC"), /does not expect/, "a lending account pointing at other reserves is refused");
await rejects(E.context(mockRpc({ owner: E.LENDING, data: lendingData({ price: 500000000000n }) }), "USDC"), /out of range/, "an exchange price below 1 is refused");
await rejects(E.context(mockRpc({ owner: E.LENDING, data: lendingData() }, T.TOKEN), "USDC"), /rewards/, "a rewards account owned by another program is refused");

const entries = E.tableEntries();
ok(entries.length === 21 && !entries.some((k) => eq(k, wallet)) && !entries.some((k) => eq(k, pubkey(LIVE.USDC.rewards)) || eq(k, pubkey(LIVE.SOL.rewards))), "the lookup table holds the 21 derived Jupiter Lend accounts: nothing of any wallet, nothing Jupiter can repoint");
const tableData = (frozen, list) => { const b = new Uint8Array(56 + 32 * list.length); b[0] = 1; b.set(u64(0xffffffffffffffffn), 4); b[21] = frozen ? 0 : 1; list.forEach((k, i) => b.set(k, 56 + 32 * i)); return b; };
E.setTable("6R8wV8n13NRumP6CcMsTqFu8mz6EBTbkmZQg3CyZbNcJ");
const tRpc = (data) => mockRpc(null, E.REWARDS, { owner: E.TABLE_PROGRAM, data });
ok((await E.table(tRpc(tableData(true, entries)))).addresses.length === 21, "a frozen table with exactly the expected accounts is used");
await rejects(E.table(tRpc(tableData(false, entries))), /still be changed/, "a table that can still be changed is refused");
await rejects(E.table(tRpc(tableData(true, [...entries.slice(0, 20), wallet]))), /expected/, "a table with one account swapped is refused");
await rejects(E.table(tRpc(tableData(true, entries.slice(0, 20)))), /expected/, "a table missing an account is refused");
E.setTable(null);
await rejects(E.table(tRpc(tableData(true, entries))), /not set up/, "without a table address Earn is off");

const posRpc = (data) => ({ account: async () => ({ owner: T.TOKEN, data }) });
const tok = new Uint8Array(165); tok.set(usdc.fToken, 0); tok.set(wallet, 32); tok.set(u64(9304387n), 64);
const p = await E.position(posRpc(tok), wallet, usdc);
ok(p.shares === 9304387n && p.assets === (9304387n * price) / 1000000000000n, "a position is valued at the on-chain exchange price");
const other = tok.slice(); other.set(T.WSOL, 32);
ok((await E.position(posRpc(other), wallet, usdc)).shares === 0n, "a token account owned by someone else counts as no position");

ok(E.earnAssetOf(b58encode(E.ASSETS.USDC.jl)) === "USDC" && E.earnAssetOf(b58encode(E.ASSETS.SOL.jl)) === "SOL" && E.earnAssetOf(b58encode(T.WSOL)) === null, "share token mints map to their Earn asset, other mints to none");
ok((await E.exchangePrice(mockRpc({ owner: E.LENDING, data: lendingData() }), "USDC")) === price, "the portfolio reads the share price from the lending account");
ok((await E.exchangePrice(mockRpc({ owner: T.TOKEN, data: lendingData() }), "USDC")) === null && (await E.exchangePrice(mockRpc({ owner: E.LENDING, data: lendingData({ price: 1n }) }), "USDC")) === null, "a wrong owner or an absurd price gives no portfolio value instead of a wrong one");
const ra = E.withdrawPlan(wallet, usdc, { shares: 5n * 1000000n, closeShares: true });
ok(ra.ixs.at(-1)[2][0] === 9 && eq(ra.ixs.at(-1)[1][0][0], T.ata(wallet, usdc.fToken)) && eq(ra.ixs.at(-1)[1][1][0], wallet), "withdraw all closes the emptied share account and returns its rent to this wallet");
ok(E.withdrawPlan(wallet, usdc, { amount: 1000000n }).ixs.at(-1)[2][0] !== 9, "a partial withdraw keeps the share account");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
