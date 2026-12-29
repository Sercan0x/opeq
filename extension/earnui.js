import * as E from "./lib/earn.js";
import * as T from "./lib/tokens.js";
import { b58encode, compileV0, unsignedTx } from "./lib/solana.js";

const CU = 600000;
const API = "https://api.jup.ag/lend/v1/earn/tokens";
const ATA_RENT = 2039280n;
const SOL_KEEP = 30000000n;
const MIN_UNITS = 1000n;
const ERRORS = {
  6001: "the pool would give fewer shares than shown; the rate moved, refresh and try again",
  6013: "Jupiter Lend does not have that much free to pay out right now; try a smaller amount or later",
  6028: "Jupiter Lend's withdrawal limit for this pool is reached for now; it rises again block by block, try later or a smaller amount",
  6030: "that amount is too small for Jupiter Lend",
};
let x = null;
let state = null;

const me = () => { const s = x.session(); if (!s) throw new Error("unlock a wallet first"); return s.wallet; };
const fmt = (v, d) => T.formatAmount(v, d);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

async function rates() {
  try {
    const r = await fetch(API, { signal: AbortSignal.timeout(8000), redirect: "error" });
    if (!r.ok) return {};
    const list = await r.json();
    if (!Array.isArray(list)) return {};
    const out = {};
    for (const name of Object.keys(E.ASSETS)) {
      const t = list.find((t) => t && t.address === b58encode(E.ASSETS[name].jl));
      if (!t) continue;
      const rate = Number(t.totalRate), free = t.liquiditySupplyData && t.liquiditySupplyData.withdrawable;
      out[name] = { apy: Number.isFinite(rate) && rate >= 0 && rate < 10000 ? rate / 100 : null, withdrawable: /^\d{1,30}$/.test(String(free || "")) ? BigInt(free) : null };
    }
    return out;
  } catch { return {}; }
}

async function load() {
  const rpc = x.rpc(), wallet = me();
  const ctx = {};
  for (const name of Object.keys(E.ASSETS)) ctx[name] = await E.context(rpc, name);
  const tbl = await E.table(rpc);
  const pos = {};
  for (const name of Object.keys(ctx)) pos[name] = await E.position(rpc, wallet, ctx[name]);
  state = { wallet: b58encode(wallet), ctx, tbl, pos, rate: await rates() };
  return state;
}

function card(name) {
  const c = state.ctx[name], p = state.pos[name], r = state.rate[name] || {};
  const box = el("div", "ms-prop");
  box.append(el("p", "mono", `${fmt(p.assets, c.asset.decimals)} ${c.asset.symbol}`));
  box.append(el("p", "hint", `${r.apy != null ? `about ${r.apy.toFixed(2)}% a year now, it changes` : "rate not available right now"}${p.shares ? `, ${fmt(p.shares, c.asset.decimals)} ${c.asset.jlSymbol}` : ""}`));
  if (p.shares > 0n) {
    const row = el("div", "row");
    const b = el("button", "btn btn-line btn-sm", "Withdraw all"); b.type = "button";
    b.addEventListener("click", () => x.guard(() => withdraw(name, "all")));
    row.append(b);
    box.append(row);
  }
  return box;
}

export function hide() {
  state = null;
  if (x && x.$("er-list")) x.$("er-list").replaceChildren();
}

export async function refresh() {
  if (!x || !x.session()) return;
  const list = x.$("er-list");
  list.replaceChildren(el("p", "hint", "Loading..."));
  try { await load(); }
  catch (e) { list.replaceChildren(el("p", "hint", "Earn could not load. See the message below.")); throw e; }
  list.replaceChildren(...Object.keys(E.ASSETS).map(card));
}

async function after(text) {
  x.ok(text);
  x.$("er-amt").value = "";
  try { await refresh(); } catch { x.$("er-list").replaceChildren(el("p", "hint", "Press Refresh to see the new balance.")); }
}

async function balanceOf(name, s) {
  const c = s.ctx[name];
  if (c.asset.symbol === "SOL") return BigInt(await x.rpc().balance(me()));
  const a = await x.rpc().account(T.ata(me(), c.asset.mint, T.TOKEN));
  return a && a.data.length >= 72 ? new DataView(a.data.buffer, a.data.byteOffset + 64, 8).getBigUint64(0, true) : 0n;
}

async function preflight(ixs) {
  const wallet = me();
  const bh = await x.rpc().blockhash();
  const { message, signers } = compileV0(wallet, ixs, bh.hash || bh);
  const tx = unsignedTx(message, signers.length);
  const r = await x.rpc().call("simulateTransaction", [btoa(String.fromCharCode(...tx)), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }]);
  const err = r && r.value && r.value.err;
  if (!err) return;
  const custom = err.InstructionError && err.InstructionError[1] && err.InstructionError[1].Custom;
  throw new Error(ERRORS[custom] || `a test run of this transaction failed (${JSON.stringify(err).slice(0, 80)}); nothing was signed`);
}

const risk = (name) => [
  { text: "Jupiter Lend is a separate protocol. The money you lend sits in its programs, which Jupiter controls and can upgrade with ordinary keys, and it can be lost to a bug or a market event. The rate changes all the time.", warn: true },
  { text: `Only this wallet's quantum-resistant signature can move your ${E.ASSETS[name].jlSymbol}, the token that stands for your share.` },
  ...(name === "SOL" ? [{ text: "SOL is wrapped for the deposit and unwrapped in the same transaction; any wrapped SOL already in this wallet is unwrapped too." }] : []),
];

async function rentNeeded(name, s, forWithdraw) {
  const c = s.ctx[name];
  if (forWithdraw && name === "SOL") return 0n;
  const acct = forWithdraw ? T.ata(me(), c.asset.mint, T.TOKEN) : s.pos[name].account;
  return (await x.rpc().account(acct)) ? 0n : ATA_RENT;
}

async function depositFlow() {
  const s = await load();
  const name = x.$("er-asset").value;
  const c = s.ctx[name];
  const amount = T.parseAmount(x.$("er-amt").value, c.asset.decimals);
  if (amount < MIN_UNITS) throw new Error("that amount is too small for Jupiter Lend");
  const rent = await rentNeeded(name, s, false);
  const have = await balanceOf(name, s);
  if (name === "SOL") {
    if (amount + SOL_KEEP + rent > have) throw new Error(`the wallet has ${fmt(have, 9)} SOL; keep about ${fmt(SOL_KEEP + rent, 9)} SOL for fees and the share account`);
  } else {
    if (amount > have) throw new Error(`the wallet has ${fmt(have, c.asset.decimals)} ${c.asset.symbol}`);
    if (rent && BigInt(await x.rpc().balance(me())) < rent + 1000000n) throw new Error(`the first deposit needs about ${fmt(rent, 9)} SOL in the wallet for the share account; send a little SOL first`);
  }
  const plan = E.depositPlan(me(), c, amount);
  if ((await x.execSize(plan.ixs, [s.tbl])) > 1232) throw new Error("this deposit does not fit in one transaction; nothing was signed");
  await preflight(plan.ixs);
  const spend = (name === "SOL" ? amount : 0n) + rent;
  const top = await x.planTopup(plan.ixs, [s.tbl], spend);
  const r = s.rate[name] || {};
  const rows = [["Deposit", `${fmt(amount, c.asset.decimals)} ${c.asset.symbol}`], ["You get", `about ${fmt(plan.expectShares, c.asset.decimals)} ${c.asset.jlSymbol}, at least ${fmt(plan.minShares, c.asset.decimals)}`],
    ["Rate now", r.apy != null ? `about ${r.apy.toFixed(2)}% a year, it changes` : "not available"], ["Protocol", `Jupiter Lend, ${b58encode(E.LENDING)}`, true]];
  if (rent) rows.push(["Share account", `${fmt(rent, 9)} SOL deposit for the new ${c.asset.jlSymbol} account`]);
  rows.push(["Network fee", await x.fee(CU)]);
  const n = risk(name);
  if (top.note) n.push({ text: top.note.trim() });
  if (!(await x.ask({ ...x.tag(), title: `Earn on ${c.asset.symbol}`, rows, notes: n }, "Deposit"))) return;
  const sig = await x.run("depositing, grinding the signature", plan.ixs, top, { cu: CU, tables: [s.tbl], spend });
  x.log(`deposited ${fmt(amount, c.asset.decimals)} ${c.asset.symbol} to Jupiter Lend: ${sig}`, "ok");
  await after(`Deposited ${fmt(amount, c.asset.decimals)} ${c.asset.symbol}. It earns from now on.`);
}

async function withdraw(name, how) {
  const s = await load();
  const c = s.ctx[name], p = s.pos[name];
  if (p.shares <= 0n) throw new Error(`there is no ${c.asset.symbol} in Earn in this wallet`);
  let opts;
  if (how === "all") opts = { shares: p.shares, closeShares: true };
  else {
    const amount = T.parseAmount(x.$("er-amt").value, c.asset.decimals);
    if (amount < MIN_UNITS) throw new Error("that amount is too small for Jupiter Lend");
    if (amount > p.assets) throw new Error(`you have about ${fmt(p.assets, c.asset.decimals)} ${c.asset.symbol} in Earn; use Withdraw all for everything`);
    opts = { amount };
  }
  const plan = E.withdrawPlan(me(), c, opts);
  const rent = await rentNeeded(name, s, true);
  if (rent && BigInt(await x.rpc().balance(me())) < rent + 1000000n) throw new Error(`this needs about ${fmt(rent, 9)} SOL in the wallet for a ${c.asset.symbol} account; send a little SOL first`);
  if ((await x.execSize(plan.ixs, [s.tbl])) > 1232) throw new Error("this withdrawal does not fit in one transaction; nothing was signed");
  await preflight(plan.ixs);
  const top = await x.planTopup(plan.ixs, [s.tbl], rent);
  const rows = [["Withdraw", `${opts.shares != null ? "about " : ""}${fmt(plan.assets, c.asset.decimals)} ${c.asset.symbol}`]];
  if (plan.minOut != null) rows.push(["At least", `${fmt(plan.minOut, c.asset.decimals)} ${c.asset.symbol}`]);
  rows.push(["To", "this wallet"], ["Network fee", await x.fee(CU)]);
  const free = (s.rate[name] || {}).withdrawable;
  const n = [];
  if (free != null && plan.assets > free) n.push({ text: `Jupiter Lend reports about ${fmt(free, c.asset.decimals)} ${c.asset.symbol} free to pay out right now. If the pool is short, this withdrawal fails and nothing moves.`, warn: true });
  if (name === "SOL") n.push({ text: "SOL comes back unwrapped; any wrapped SOL already in this wallet is unwrapped too." });
  if (opts.closeShares) n.push({ text: `The empty ${c.asset.jlSymbol} account is closed and its deposit of about 0.002 SOL comes back to this wallet.` });
  if (top.note) n.push({ text: top.note.trim() });
  if (!(await x.ask({ ...x.tag(), title: how === "all" ? `Withdraw all ${c.asset.symbol} from Earn` : `Withdraw ${c.asset.symbol} from Earn`, rows, notes: n }, "Withdraw"))) return;
  const sig = await x.run("withdrawing, grinding the signature", plan.ixs, top, { cu: CU, tables: [s.tbl], spend: rent });
  x.log(`withdrew ${fmt(plan.assets, c.asset.decimals)} ${c.asset.symbol} from Jupiter Lend: ${sig}`, "ok");
  await after(`Withdrew ${opts.shares != null ? "about " : ""}${fmt(plan.assets, c.asset.decimals)} ${c.asset.symbol}.`);
}

export function init(ctx) {
  x = ctx;
  x.$("er-go").addEventListener("click", () => x.guard(depositFlow));
  x.$("er-out").addEventListener("click", () => x.guard(() => withdraw(x.$("er-asset").value, "some")));
  x.$("er-refresh").addEventListener("click", () => x.guard(refresh));
}
