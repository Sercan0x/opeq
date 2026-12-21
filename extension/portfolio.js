import * as PF from "./lib/portfolio.js";
import * as PX from "./lib/prices.js";
import { NET } from "./net.js";

const $ = (id) => document.getElementById(id);
const FRESH_MS = 300000, HIST_MS = 3600000, RETRY_MS = 120000, MANUAL_MS = 30000;
let api = null, vault = null, sol = null, evm = null, btc = null, coinPx = {}, hist = new Map(), histFor = "", histAt = 0, histErr = false, partial = false;
let days = 7, at = 0, gen = 0, running = null, runGen = -1, open = false;

const on = () => !!api && !!$("pf") && !!NET.mainnet && !!NET.prices;

function reset(id) {
  vault = id; sol = null; evm = null; btc = null; coinPx = {}; hist = new Map(); histFor = ""; histAt = 0; histErr = false; partial = false; at = 0; gen++;
}

function items() {
  const all = [...(sol || [])];
  for (const n of evm || []) all.push(...n.items);
  if (btc && btc.sats > 0n) all.push({ net: "btc", amount: Number(btc.sats) / 1e8, coin: "bitcoin" });
  return all.map((it) => (it.usd !== undefined ? it : { ...it, usd: it.coin && coinPx[it.coin] ? it.amount * coinPx[it.coin] : null }));
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function render() {
  const box = $("pf");
  if (!box) return;
  const s = api && api.session();
  if (!on() || !s || s.id !== vault || sol === null) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  const all = items(), t = PF.totals(all);
  $("pf-total").textContent = PX.formatUsd(t.usd);
  const sr = PF.series(all, hist, days);
  const chg = $("pf-chg");
  const ready = histAt > 0 && !partial && histFor === JSON.stringify(PF.wanted(all));
  chg.textContent = ready && sr.change !== null ? `${PF.formatChange(sr.change)} in ${days} days` : histErr || partial ? "change not available right now" : "";
  chg.className = "pf-chg" + (ready && sr.change > 0.0005 ? " up" : ready && sr.change < -0.0005 ? " down" : "");
  $("pf-spark").firstElementChild.setAttribute("d", ready && t.usd > 0 ? PF.sparkPath(sr.points, 120, 36) : "");
  $("pf-spark").classList.toggle("down", ready && sr.change < 0);
  for (const b of $("pf").querySelectorAll("[data-days]")) b.setAttribute("aria-pressed", String(Number(b.dataset.days) === days));
  const list = $("pf-nets");
  list.textContent = "";
  const rows = t.nets.filter((n) => n.usd > 0 || n.unpriced);
  const failed = (evm || []).filter((n) => n.failed);
  for (const n of rows) {
    const info = api.chainInfo(n.net) || { name: String(n.net) };
    const row = el("div", "pf-row");
    const ico = el("i", "chain-ico" + (info.logo ? ` logo l-${info.logo}` : ""));
    if (!info.logo && info.color) ico.style.background = info.color;
    const name = el("span", "pf-name", info.name);
    const val = el("span", "pf-val mono", n.usd > 0 ? PX.formatUsd(n.usd) : "no price");
    row.append(ico, name, val);
    if (n.unpriced && n.usd > 0) row.append(el("small", "pf-un", `+${n.unpriced} without a price`));
    list.append(row);
  }
  if (!rows.length) list.append(el("p", "pf-empty", "Nothing held yet on any network."));
  list.classList.toggle("hidden", !open);
  $("pf-more").setAttribute("aria-expanded", String(open));
  $("pf-more").textContent = open ? "HIDE" : "NETWORKS";
  const notes = [];
  if (evm === null) notes.push("EVM networks show up here after you open one of them once.");
  if (failed.length) notes.push(`${failed.map((n) => (api.chainInfo(n.net) || {}).name || n.net).join(", ")} could not be read right now and ${failed.length > 1 ? "are" : "is"} left out.`);
  if (btc === null) notes.push("Bitcoin shows up after you open it once.");
  else if (btc.at && Date.now() - btc.at > 600000) notes.push(`Bitcoin as of ${new Date(btc.at).toLocaleString()}.`);
  if (t.unpriced) notes.push(`${t.unpriced} token${t.unpriced > 1 ? "s" : ""} without a price ${t.unpriced > 1 ? "are" : "is"} not in the total.`);
  if (ready && t.usd > 0) notes.push("The chart prices what you hold now at each day's price. Stablecoins count as $1.");
  const note = $("pf-note");
  note.textContent = notes.join(" ");
  const a = el("a", "", PX.ATTRIBUTION.text);
  a.href = PX.ATTRIBUTION.href; a.target = "_blank"; a.rel = "noopener noreferrer";
  note.append(notes.length ? " " : "", a);
}

async function loadHistory(g) {
  const asked = PF.wanted(items());
  const key = JSON.stringify(asked);
  if (key === histFor && Date.now() - histAt < (partial ? RETRY_MS : HIST_MS)) return;
  try {
    const h = await PF.fetchHistory(NET.prices, asked);
    if (g !== gen) return;
    hist = h.hist; partial = h.missing; histFor = key; histAt = Date.now(); histErr = false;
  } catch {
    if (g !== gen) return;
    histErr = true;
  }
  render();
}

export async function refresh(force = false) {
  if (!on()) return;
  const s = api.session();
  if (!s) return;
  if (s.id !== vault) reset(s.id);
  if (running && runGen === gen) return running;
  if (Date.now() - at < (force ? MANUAL_MS : FRESH_MS)) { render(); return topUp(); }
  const g = gen;
  at = Date.now();
  runGen = g;
  const run = running = (async () => {
    const [e, b] = await Promise.all([api.evmHoldings().catch(() => null), Promise.resolve(api.btcLast(s.id))]);
    if (g !== gen) return;
    evm = e;
    if (b && (!btc || b.at >= btc.at)) btc = b;
    coinPx = {};
    await topUp(g);
  })();
  try { await run; } finally { if (running === run) running = null; }
}

async function topUp(g = gen) {
  const coins = [...new Set(items().filter((it) => it.coin && it.usd === null && !Object.prototype.hasOwnProperty.call(coinPx, it.coin)).map((it) => it.coin))];
  if (coins.length) {
    let got = {};
    try { got = (await PX.fetchPrices(NET.prices, { coins })).coins; } catch {}
    if (g !== gen) return;
    coinPx = { ...coinPx, ...got };
  }
  render();
  await loadHistory(g);
}

export function evmReady() {
  if (!on() || !api.session() || api.session().id !== vault || evm !== null) return;
  const go = () => { if (evm === null) { at = 0; refresh(false).catch(() => {}); } };
  if (running) running.finally(go).catch(() => {}); else go();
}

export function stop() {
  reset(null);
  open = false;
  if ($("pf")) $("pf").classList.add("hidden");
}

export function init(a) {
  api = a;
  const box = $("pf");
  if (!box) return;
  if (!NET.mainnet || !NET.prices) { box.remove(); return; }
  $("pf-more").addEventListener("click", () => { open = !open; render(); });
  for (const b of box.querySelectorAll("[data-days]")) b.addEventListener("click", () => { days = Number(b.dataset.days); render(); });
  $("pf-refresh").addEventListener("click", () => refresh(true).catch(() => {}));
  document.addEventListener("opeq:holdings", (ev) => {
    const d = ev.detail;
    const s = api.session();
    if (!d || !s || d.vault !== s.id) return;
    if (s.id !== vault) reset(s.id);
    if (d.net === "sol") sol = d.items;
    if (d.net === "btc") btc = d.last;
    render();
    if (Date.now() - at < FRESH_MS || (running && runGen === gen)) topUp().catch(() => {});
    else refresh(false).catch(() => {});
  });
}
