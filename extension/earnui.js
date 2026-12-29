import * as E from "./lib/earn.js";
import * as T from "./lib/tokens.js";
import { b58encode } from "./lib/solana.js";

const CU = 600000;
const API = "https://api.jup.ag/lend/v1/earn/tokens";
let x = null;
let state = null;

const me = () => x.session().wallet;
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
  const rpc = x.rpc();
  const ctx = {};
  for (const name of Object.keys(E.ASSETS)) ctx[name] = await E.context(rpc, name);
  const tbl = await E.table(rpc, Object.values(ctx));
  const pos = {};
  for (const name of Object.keys(ctx)) pos[name] = await E.position(rpc, me(), ctx[name]);
  state = { ctx, tbl, pos, rate: await rates() };
  return state;
}

function card(name) {
  const c = state.ctx[name], p = state.pos[name], r = state.rate[name] || {};
  const box = el("div", "ms-prop");
  box.append(el("p", "mono", `${fmt(p.assets, c.asset.decimals)} ${c.asset.symbol}`));
  box.append(el("p", "hint", `${r.apy != null ? `about ${r.apy.toFixed(2)}% a year now, it changes` : "rate not available right now"}${p.shares ? `, ${fmt(p.shares, c.asset.decimals)} ${c.asset.jlSymbol}` : ""}`));
  if (p.shares > 0n) {
    const row = el("div", "row");
    const btn = (label, fn, cls = "btn btn-line btn-sm") => { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", () => x.guard(() => fn(name))); row.append(b); };
    btn("Withdraw some", withdrawSome);
    btn("Withdraw all", withdrawAll, "btn btn-solid btn-sm");
    box.append(row);
  }
  return box;
}

export async function refresh() {
  if (!x || !x.session()) return;
  const list = x.$("en-list");
  list.replaceChildren(el("p", "hint", "Loading..."));
  await load();
  list.replaceChildren(...Object.keys(E.ASSETS).map(card));
}

async function balanceOf(name) {
  const c = state.ctx[name];
  if (c.asset.symbol === "SOL") return BigInt(await x.rpc().balance(me()));
  const a = await x.rpc().account(T.ata(me(), c.asset.mint, T.TOKEN));
  return a && a.data.length >= 72 ? new DataView(a.data.buffer, a.data.byteOffset + 64, 8).getBigUint64(0, true) : 0n;
}

const notes = (name) => [
  { text: "Jupiter Lend lends this money out and pays interest. Your share is a token in this wallet, controlled by its quantum-resistant signature: no Ed25519 key can withdraw it." },
  { text: "Jupiter Lend is a separate protocol with smart contract and market risk, and money can be lost. Its rate changes all the time. Large withdrawals can wait a short while when much of the pool is lent out." },
  ...(name === "SOL" ? [{ text: "SOL is wrapped for the deposit and unwrapped again in the same transaction." }] : []),
];

async function depositFlow() {
  const s = state || (await load());
  const name = x.$("en-asset").value;
  const c = s.ctx[name];
  const amount = T.parseAmount(x.$("en-amt").value, c.asset.decimals);
  const keep = name === "SOL" ? 30000000n : 0n;
  const have = await balanceOf(name);
  if (amount + keep > have) throw new Error(name === "SOL" ? `the wallet has ${fmt(have, 9)} SOL; keep about 0.03 SOL for fees and account deposits` : `the wallet has ${fmt(have, c.asset.decimals)} ${c.asset.symbol}`);
  const plan = E.depositPlan(me(), c, amount);
  if ((await x.execSize(plan.ixs, [s.tbl])) > 1232) throw new Error("this deposit does not fit in one transaction; nothing was signed");
  const top = await x.planTopup(plan.ixs, [s.tbl], name === "SOL" ? amount : 0n);
  const r = s.rate[name] || {};
  const rows = [["Deposit", `${fmt(amount, c.asset.decimals)} ${c.asset.symbol}`], ["You get", `about ${fmt(plan.expectShares, c.asset.decimals)} ${c.asset.jlSymbol}, at least ${fmt(plan.minShares, c.asset.decimals)}`],
    ["Rate now", r.apy != null ? `about ${r.apy.toFixed(2)}% a year` : "not available"], ["Protocol", `Jupiter Lend, ${b58encode(E.LENDING)}`, true], ["Network fee", await x.fee(CU)]];
  const n = notes(name);
  if (top.note) n.push({ text: top.note.trim() });
  if (!(await x.ask({ ...x.tag(), title: `Earn on ${c.asset.symbol}`, rows, notes: n }, "Deposit"))) return;
  const sig = await x.run("depositing, grinding the signature", plan.ixs, top, { cu: CU, tables: [s.tbl], spend: name === "SOL" ? amount : 0n });
  x.log(`deposited ${fmt(amount, c.asset.decimals)} ${c.asset.symbol} to Jupiter Lend: ${sig}`, "ok");
  x.ok(`Deposited ${fmt(amount, c.asset.decimals)} ${c.asset.symbol}. It earns from now on.`);
  x.$("en-amt").value = "";
  await refresh();
}

async function withdraw(name, opts, label) {
  const s = await load();
  const c = s.ctx[name], p = s.pos[name];
  if (opts.amount != null && opts.amount > p.assets) throw new Error(`you have about ${fmt(p.assets, c.asset.decimals)} ${c.asset.symbol} in Earn`);
  const plan = E.withdrawPlan(me(), c, opts);
  const free = (s.rate[name] || {}).withdrawable;
  if (free != null && plan.assets > free) throw new Error(`Jupiter Lend can pay out about ${fmt(free, c.asset.decimals)} ${c.asset.symbol} right now; try a smaller amount or again later`);
  if ((await x.execSize(plan.ixs, [s.tbl])) > 1232) throw new Error("this withdrawal does not fit in one transaction; nothing was signed");
  const top = await x.planTopup(plan.ixs, [s.tbl], 0n);
  const rows = [["Withdraw", `${opts.shares != null ? "about " : ""}${fmt(plan.assets, c.asset.decimals)} ${c.asset.symbol}`], ["To", "this wallet"], ["Network fee", await x.fee(CU)]];
  if (plan.minOut != null) rows.splice(1, 0, ["At least", `${fmt(plan.minOut, c.asset.decimals)} ${c.asset.symbol}`]);
  const n = top.note ? [{ text: top.note.trim() }] : [];
  if (!(await x.ask({ ...x.tag(), title: label, rows, notes: n }, "Withdraw"))) return;
  const sig = await x.run("withdrawing, grinding the signature", plan.ixs, top, { cu: CU, tables: [s.tbl] });
  x.log(`withdrew ${fmt(plan.assets, c.asset.decimals)} ${c.asset.symbol} from Jupiter Lend: ${sig}`, "ok");
  x.ok(`Withdrew ${opts.shares != null ? "about " : ""}${fmt(plan.assets, c.asset.decimals)} ${c.asset.symbol}.`);
  await refresh();
}

async function withdrawSome(name) {
  const c = state.ctx[name];
  const text = x.$("en-amt").value.trim();
  if (!text) throw new Error(`enter the amount of ${c.asset.symbol} to withdraw in the amount box, then press Withdraw some`);
  await withdraw(name, { amount: T.parseAmount(text, c.asset.decimals) }, `Withdraw ${c.asset.symbol} from Earn`);
  x.$("en-amt").value = "";
}

async function withdrawAll(name) {
  const p = state.pos[name];
  await withdraw(name, { shares: p.shares }, `Withdraw all ${state.ctx[name].asset.symbol} from Earn`);
}

export function init(ctx) {
  x = ctx;
  x.$("en-go").addEventListener("click", () => x.guard(depositFlow));
  x.$("en-refresh").addEventListener("click", () => x.guard(refresh));
}
