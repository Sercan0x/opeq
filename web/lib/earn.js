import { pubkey, findPda, concat, u64, eq, b58encode, SYSTEM } from "./solana.js";
import * as T from "./tokens.js";

export const LENDING = pubkey("jup3YeL8QhtSx1e253b2FDvsMNC87fDrgQZivbrndc9");
export const LIQUIDITY = pubkey("jupeiUmn818Jg1ekPURTpr4mFo29p46vygyykFJ3wZC");
export const REWARDS = pubkey("jup7TthsMgcR9Y3L277b8Eo9uboVSmu1utkuXHNUKar");
export const USDC = pubkey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const enc = new TextEncoder();
const PRICE = 1000000000000n;
const LENDING_DISC = [135, 199, 82, 16, 249, 131, 182, 241];
const DISC = {
  depositMin: [116, 144, 16, 97, 118, 109, 40, 119],
  withdrawMax: [47, 197, 183, 171, 239, 18, 245, 171],
  redeemMin: [235, 189, 237, 56, 166, 180, 184, 149],
};
export const SLIP_BPS = 50n;
export const TABLE_PROGRAM = pubkey("AddressLookupTab1e1111111111111111111111111");
export let TABLE = null;
export const setTable = (k) => { TABLE = k ? pubkey(k) : null; };

export const ASSETS = Object.freeze({
  USDC: Object.freeze({ symbol: "USDC", mint: USDC, decimals: 6, jl: pubkey("9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D"), jlSymbol: "jlUSDC" }),
  SOL: Object.freeze({ symbol: "SOL", mint: T.WSOL, decimals: 9, jl: pubkey("2uQsyo1fXXQkDtcpXnLofWy88PxcvnfH2L8FPSE62FVU"), jlSymbol: "jlWSOL" }),
});

const pda = (seeds, program) => findPda(seeds.map((s) => (typeof s === "string" ? enc.encode(s) : s)), program).key;

export function addresses(asset) {
  const a = ASSETS[asset];
  if (!a) throw new Error("unknown Earn asset");
  const fToken = pda(["f_token_mint", a.mint], LENDING);
  if (!eq(fToken, a.jl)) throw new Error(`the ${a.jlSymbol} mint does not follow from the lending program`);
  const lending = pda(["lending", a.mint, fToken], LENDING);
  const liquidity = pda(["liquidity"], LIQUIDITY);
  return {
    asset: a, fToken, lending, liquidity,
    admin: pda(["lending_admin"], LENDING),
    reserve: pda(["reserve", a.mint], LIQUIDITY),
    rateModel: pda(["rate_model", a.mint], LIQUIDITY),
    supply: pda(["user_supply_position", a.mint, lending], LIQUIDITY),
    vault: T.ata(liquidity, a.mint, T.TOKEN),
  };
}

const rdU64 = (d, o) => new DataView(d.buffer, d.byteOffset + o, 8).getBigUint64(0, true);

export function parseLending(data) {
  if (!data || data.length < 196 || !LENDING_DISC.every((b, i) => data[i] === b)) throw new Error("that is not a Jupiter Lend lending account");
  return {
    mint: data.slice(8, 40), fToken: data.slice(40, 72), id: data[72] | (data[73] << 8), decimals: data[74],
    rewards: data.slice(75, 107), liquidityPrice: rdU64(data, 107), tokenPrice: rdU64(data, 115), updated: rdU64(data, 123),
    reserve: data.slice(131, 163), supply: data.slice(163, 195),
  };
}

export async function context(rpc, asset) {
  const ad = addresses(asset);
  const acc = await rpc.account(ad.lending);
  if (!acc || !eq(acc.owner, LENDING)) throw new Error("the Jupiter Lend market for this asset was not found on chain");
  const l = parseLending(acc.data);
  if (!eq(l.mint, ad.asset.mint) || !eq(l.fToken, ad.fToken) || l.decimals !== ad.asset.decimals) throw new Error("the Jupiter Lend market on chain is not the one this wallet expects");
  if (!eq(l.reserve, ad.reserve) || !eq(l.supply, ad.supply)) throw new Error("the Jupiter Lend market points at accounts this wallet does not expect");
  if (l.tokenPrice < PRICE || l.tokenPrice > 10n * PRICE) throw new Error("the Jupiter Lend exchange price is out of range");
  const rw = await rpc.account(l.rewards);
  if (!rw || !eq(rw.owner, REWARDS)) throw new Error("the Jupiter Lend rewards account is not owned by the rewards program");
  return { ...ad, rewards: l.rewards, price: l.tokenPrice, updated: l.updated };
}

export const sharesFor = (assets, price) => (assets * PRICE) / price;
export const assetsFor = (shares, price) => (shares * price) / PRICE;
const lessSlip = (v) => (v * (10000n - SLIP_BPS)) / 10000n;

function depositMetas(wallet, c, from, to) {
  return [[wallet, true, true], [from, false, true], [to, false, true], [c.asset.mint, false, false], [c.admin, false, false],
    [c.lending, false, true], [c.fToken, false, true], [c.reserve, false, true], [c.supply, false, true], [c.rateModel, false, false],
    [c.vault, false, true], [c.liquidity, false, true], [LIQUIDITY, false, false], [c.rewards, false, false],
    [T.TOKEN, false, false], [T.ATA_PROG, false, false], [SYSTEM, false, false]];
}

function withdrawMetas(wallet, c, from, to) {
  return [[wallet, true, true], [from, false, true], [to, false, true], [c.admin, false, false], [c.lending, false, true],
    [c.asset.mint, false, false], [c.fToken, false, true], [c.reserve, false, true], [c.supply, false, true], [c.rateModel, false, false],
    [c.vault, false, true], [LENDING, false, false], [c.liquidity, false, true], [LIQUIDITY, false, false], [c.rewards, false, false],
    [T.TOKEN, false, false], [T.ATA_PROG, false, false], [SYSTEM, false, false]];
}

export function depositPlan(wallet, c, amount) {
  if (amount <= 0n) throw new Error("enter an amount to deposit");
  const isSol = eq(c.asset.mint, T.WSOL);
  const from = T.ata(wallet, c.asset.mint, T.TOKEN), to = T.ata(wallet, c.fToken, T.TOKEN);
  const minShares = lessSlip(sharesFor(amount, c.price));
  if (minShares <= 0n) throw new Error("that amount is too small to deposit");
  const ixs = [];
  if (isSol) ixs.push(T.createAtaIdempotent(wallet, wallet, T.WSOL), T.solTransfer(wallet, from, amount), T.syncNative(from));
  ixs.push(T.createAtaIdempotent(wallet, wallet, c.fToken));
  ixs.push([LENDING, depositMetas(wallet, c, from, to), concat(new Uint8Array(DISC.depositMin), u64(amount), u64(minShares))]);
  if (isSol) ixs.push(T.closeAccount(from, wallet, wallet));
  return { ixs, minShares, expectShares: sharesFor(amount, c.price) };
}

export function withdrawPlan(wallet, c, { amount = null, shares = null, closeShares = false }) {
  const isSol = eq(c.asset.mint, T.WSOL);
  const from = T.ata(wallet, c.fToken, T.TOKEN), to = T.ata(wallet, c.asset.mint, T.TOKEN);
  let core, expect;
  if (shares != null) {
    if (shares <= 0n) throw new Error("there is nothing to withdraw");
    const minOut = lessSlip(assetsFor(shares, c.price));
    core = concat(new Uint8Array(DISC.redeemMin), u64(shares), u64(minOut));
    expect = { assets: assetsFor(shares, c.price), minOut };
  } else {
    if (!amount || amount <= 0n) throw new Error("enter an amount to withdraw");
    const maxShares = sharesFor(amount, c.price) + 2n;
    core = concat(new Uint8Array(DISC.withdrawMax), u64(amount), u64(maxShares));
    expect = { assets: amount, maxShares };
  }
  const ixs = [T.createAtaIdempotent(wallet, wallet, c.asset.mint), [LENDING, withdrawMetas(wallet, c, from, to), core]];
  if (isSol) ixs.push(T.closeAccount(to, wallet, wallet));
  if (shares != null && closeShares) ixs.push(T.closeAccount(from, wallet, wallet));
  return { ixs, ...expect };
}

export async function position(rpc, wallet, c) {
  const acc = T.ata(wallet, c.fToken, T.TOKEN);
  const a = await rpc.account(acc);
  if (!a || !eq(a.owner, T.TOKEN) || a.data.length < 72 || !eq(a.data.slice(0, 32), c.fToken) || !eq(a.data.slice(32, 64), wallet)) return { account: acc, shares: 0n, assets: 0n };
  const shares = rdU64(a.data, 64);
  return { account: acc, shares, assets: assetsFor(shares, c.price) };
}

export function tableEntries() {
  const out = [LENDING, LIQUIDITY, T.TOKEN, T.ATA_PROG, SYSTEM];
  for (const name of Object.keys(ASSETS)) {
    const c = addresses(name);
    out.push(c.asset.mint, c.fToken, c.lending, c.admin, c.liquidity, c.reserve, c.rateModel, c.supply, c.vault);
  }
  const seen = new Set();
  return out.filter((k) => { const id = b58encode(k); if (seen.has(id)) return false; seen.add(id); return true; });
}

export function parseTable(data) {
  if (!data || data.length < 56 || new DataView(data.buffer, data.byteOffset, 4).getUint32(0, true) !== 1) throw new Error("not an address lookup table");
  const deactivation = new DataView(data.buffer, data.byteOffset + 4, 8).getBigUint64(0, true);
  const frozen = data[21] === 0;
  const authority = frozen ? null : data.slice(22, 54);
  const addresses = [];
  for (let o = 56; o + 32 <= data.length; o += 32) addresses.push(data.slice(o, o + 32));
  return { deactivation, frozen, authority, addresses };
}

export async function table(rpc) {
  if (!TABLE) throw new Error("Earn is not set up in this build");
  const acc = await rpc.account(TABLE);
  if (!acc || !eq(acc.owner, TABLE_PROGRAM)) throw new Error("the Earn lookup table was not found on chain");
  const t = parseTable(acc.data);
  if (!t.frozen || t.deactivation !== 0xffffffffffffffffn) throw new Error("the Earn lookup table can still be changed, refusing to use it");
  const want = tableEntries();
  if (t.addresses.length !== want.length || !want.every((k, i) => eq(k, t.addresses[i]))) throw new Error("the Earn lookup table does not hold the expected Jupiter Lend accounts");
  return { key: TABLE, addresses: t.addresses };
}

export const earnAssetOf = (mint) => Object.keys(ASSETS).find((n) => b58encode(ASSETS[n].jl) === mint) || null;

export async function exchangePrice(rpc, asset) {
  const ad = addresses(asset);
  const acc = await rpc.account(ad.lending);
  if (!acc || !eq(acc.owner, LENDING)) return null;
  const l = parseLending(acc.data);
  if (!eq(l.fToken, ad.fToken) || l.tokenPrice < PRICE || l.tokenPrice > 10n * PRICE) return null;
  return l.tokenPrice;
}
