import * as QVa from "./lib/qvault.js";
import { V4Gpu } from "./lib/qv4gpu.js";
import { V3Gpu } from "./lib/qv3gpu.js";
import * as Q3 from "./lib/qv3.js";
import { Slipstream, MAX_FEE_RATE } from "./lib/bitcoin.js";
import * as Q4 from "./lib/qv4.js";
import * as L from "./lib/legacy.js";
import { txid as txidOf } from "./lib/quantum.js";
import { NET } from "./net.js";

const $ = (id) => document.getElementById(id);
const NETNAME = NET.mainnet ? "main" : "signet";
const EXPLORER = NET.mainnet ? "https://mempool.space" : "https://mempool.space/signet";
const EXPECTED = { "v4-88": 2 ** 42.7, "v4-96": 2 ** 50.7, "v4-test": 2 ** 18.7, "v4-unit": 2 ** 11.3, "v4c-88": 2 ** 39.8, "v4c-96": 2 ** 47.8, "v4c-test": 2 ** 15.8, "v4c-unit": 2 ** 7.8 };
const LABEL = { "v4-88": "88-bit", "v4-96": "96-bit", "v4-test": "test level", "v4-unit": "unit test", "v4c-88": "88-bit", "v4c-96": "96-bit", "v4c-test": "test level", "v4c-unit": "unit test", "v3-124": "124-bit", "v3-132": "132-bit", "v3-140": "140-bit", "v3-test": "test level" };
const V3_SECONDS = { "v3-124": 40, "v3-132": 200, "v3-140": 14000, "v3-test": 2 };
const SHORT = { "v4-88": "standard, 88-bit", "v4-96": "strong, 96-bit", "v4-test": "test level", "v4-unit": "unit test", "v4c-88": "standard, 88-bit", "v4c-96": "strong, 96-bit", "v4c-test": "test level", "v4c-unit": "unit test", "v3-124": "maximum, 124-bit", "v3-132": "maximum, 132-bit", "v3-140": "maximum, 140-bit", "v3-test": "test level" };
const isV3 = (kind) => QVa.schemeOf(kind) === "v3";
const V3_MAINNET = false;
const KIT_KEEP = 24 * 3600 * 1000;
const RATE_KEY = "opeq:qv-rate";
const GO_KEY = "opeq:qv-go";
const DEFAULT_RATE = 3e8;
let ui = null, btc = null, gpu = null, running = null, starting = false, stop = false, formOpen = false, rateAt = 0;
const live = { gpu: "", text: "", pct: 0 };

const readJson = (k, f) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v === null ? f : v; } catch { return f; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const storeKey = () => { const s = ui.session(); return s ? `opeq:btc-qvaults:${NETNAME}:${s.id}` : null; };
const records = () => {
  const k = storeKey();
  if (!k) return [];
  const raw = readJson(k, []);
  const before = JSON.stringify(raw);
  const list = raw.map(norm);
  if (JSON.stringify(list) !== before) writeJson(k, list);
  return list;
};
const saveAll = (list) => { const k = storeKey(); if (k) writeJson(k, list); };
const idOf = QVa.idOf;
const byId = (id) => records().find((r) => idOf(r) === id);
const updateRec = (rec) => { const list = records(); const i = list.findIndex((r) => idOf(r) === idOf(rec)); if (i < 0 || list[i].status !== "solving" || list[i].kit) return false; list[i] = rec; saveAll(list); return true; };
const hasLocks = () => !!(globalThis.navigator && navigator.locks && navigator.locks.request);
const withLock = (name, fn, opts = {}) => (hasLocks() ? navigator.locks.request(name, opts, fn) : fn({}));
const solvingNow = async () => { if (!hasLocks() || !navigator.locks.query) return new Set(); const q = await navigator.locks.query(); return new Set((q.held || []).map((l) => l.name).filter((n) => n.startsWith("opeq-qv-solve:")).map((n) => n.slice(14))); };
const outpointsOf = (r) => r.steps.map((st, k) => `${r.txid}:${voutOf(r, k)}`);
const saveRec = (rec) => { const list = records(); const i = list.findIndex((r) => idOf(r) === idOf(rec)); if (i < 0) list.push(rec); else list[i] = rec; saveAll(list); };
const nextIndex = () => records().filter((r) => !isV3(r.kind)).reduce((n, r) => Math.max(n, r.firstIndex + r.steps.length), 0);
export const reserved = () => QVa.reservedOutpoints(records());
export const held = () => new Set(records().flatMap((r) => [...r.steps.map((s) => s.hot), ...((r.status === "solving" || r.status === "sealed") && r.change ? [r.change] : [])]));

const dur = (sec) => (sec < 2 ? "a moment" : sec < 120 ? `${Math.round(sec)} seconds` : sec < 7200 ? `${Math.round(sec / 60)} minutes` : sec < 172800 ? `${(sec / 3600).toFixed(1)} hours` : `${Math.round(sec / 86400)} days`);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const short = (a) => (a.length > 16 ? `${a.slice(0, 8)}...${a.slice(-6)}` : a);
const tagFor = () => (NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds");
const measured = () => { const r = Number(localStorage.getItem(RATE_KEY)); return r > 0 ? r : 0; };
const rateOf = () => measured() || DEFAULT_RATE;
const voutOf = (rec, k) => (Number.isSafeInteger(rec.steps[k].vout) ? rec.steps[k].vout : k);
const sentOf = (rec, k) => (rec.sent && rec.sent[k]) || (rec.withdrawn && rec.withdrawn[k] && rec.wtx && rec.wtx[k]) || null;
const solvedCount = (rec) => Object.keys(rec.wtx || {}).length;
function norm(rec) {
  if (!rec.wtx) rec.wtx = {};
  for (const [k, v] of Object.entries(rec.solved || {})) if (typeof v === "string" && !rec.wtx[k]) { try { rec.wtx[k] = txidOf(L.parseTx(L.unhex(v))); } catch { delete rec.solved[k]; } }
  if (rec.kit) rec.solved = {};
  if (rec.kit && rec.status === "funded" && rec.steps.every((s) => rec.mined && rec.mined[s.k] && rec.gone && rec.gone[s.k] && Date.now() - rec.mined[s.k] > KIT_KEEP)) delete rec.kit;
  return rec;
}

async function persist() {
  const usb = globalThis.OPEQ_USB;
  if (usb && usb.ls && usb.ls.flush) await usb.ls.flush();
}

async function trust(rec, master, wallet) {
  const signed = await QVa.verifyRecord(master, rec);
  for (const st of rec.steps) {
    let mine = false;
    if (Number.isSafeInteger(st.hotIndex)) mine = (await wallet.key(0, st.hotIndex)).address === st.hot;
    else mine = !!(wallet.view && wallet.view.some((r) => r.address === st.hot));
    if (!mine) throw new Error("a vault part pays to an address that is not this wallet's; nothing was signed or sent");
  }
  if (!signed) { await QVa.signRecord(master, rec); saveRec(rec); }
}

async function txKnown(wallet, txid) {
  let pub = { known: false, definite: false };
  try { pub = await wallet.api.status(txid); } catch {}
  if (pub.known) return pub;
  if (NET.mainnet) { try { const m = await new Slipstream().status(txid); if (m.known) return m; return { known: false, definite: pub.definite && m.definite }; } catch {} }
  return { known: false, definite: !!pub.definite };
}

async function onChain(rec, master, wallet) {
  if (rec.recovered) return false;
  if (isV3(rec.kind)) { const k = await txKnown(wallet, rec.txid); if (k.known) return true; if (rec.lockSent && !k.definite) throw new Error("could not check whether the lock already reached a miner; try again in a minute"); return false; }
  const st = rec.steps[0];
  const idx = Number.isSafeInteger(st.index) ? st.index : rec.firstIndex;
  const a = await wallet.api.address(QVa.vaultAddress(master, idx, rec.kind, rec.net), !wallet.api.test);
  return a.funded > 0;
}
const say = (id, text) => { const e = $(id); if (e) e.textContent = text; };
const link = (cls, text, href) => { const a = el("a", cls, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; };
const button = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; };
const act = (fn) => () => ui.guard("bt-qv-err", "bt-qv-ok", fn);

function solveTime(kind, parts) {
  const sec = isV3(kind) ? (V3_SECONDS[kind] * parts * DEFAULT_RATE) / rateOf() : (EXPECTED[kind] * parts) / rateOf();
  return `${dur(sec)} ${measured() ? "on this computer" : "on a typical laptop graphics card"}`;
}

function estimate() {
  const e = $("bt-qv-est");
  if (!e) return;
  const kind = $("bt-qv-level").value, parts = Number($("bt-qv-n").value);
  e.textContent = `Solving takes about ${solveTime(kind, parts)}, on average. Keep this tab open while it runs; you can pause and resume.` + (isV3(kind) ? " Maximum levels are not relayed by normal Bitcoin nodes: the lock and every withdrawal go straight to a mining pool's public service (MARA Slipstream), and confirm when that pool mines a block, often within a few hours. Their network fees are much higher, about 12 KB of transaction per part." : "");
}

function stepper(stage) {
  const ol = el("ol", "qv-steps");
  ["Set up", "Solve", "Lock", "Take out"].forEach((t, i) => ol.append(el("li", i < stage ? "done" : i === stage ? "now" : "", t)));
  return ol;
}

function item(rec) {
  const n = rec.steps.length;
  const total = rec.steps.reduce((a, s) => a + BigInt(s.amount), 0n);
  const out = rec.steps.filter((s) => sentOf(rec, s.k)).length;
  const stage = rec.status === "solving" ? 1 : rec.status === "sealed" ? 2 : out === n ? 4 : 3;
  const card = el("section", "qv-item");
  const head = el("div", "qv-head");
  head.append(el("strong", "qv-amt", `${btc.fmt(total)} BTC`), el("span", "qv-sub", `in ${n} part${n > 1 ? "s" : ""}`), el("span", "qv-tag", SHORT[rec.kind]));
  card.append(head, stepper(stage));
  const row = el("div", "row qv-row");
  if (rec.status === "solving") {
    const done = solvedCount(rec);
    if (running === idOf(rec)) {
      card.append(el("p", "hint", live.gpu));
      const bar = el("div", "progress"), fill = el("div");
      fill.id = "bt-qv-bar"; fill.style.width = `${live.pct}%`;
      bar.append(fill);
      const st = el("p", "qv-status", live.text); st.id = "bt-qv-status";
      card.append(bar, st);
      const pause = button("btn btn-sm", stop ? "Pausing..." : "Pause", () => { stop = true; pause.textContent = "Pausing..."; pause.disabled = true; });
      pause.disabled = stop;
      row.append(pause);
    } else {
      const started = done || (rec.progress && Object.keys(rec.progress).length);
      card.append(el("p", "qv-status", started ? `Paused with ${done} of ${n} part${n > 1 ? "s" : ""} solved. It continues where it stopped.` : `Ready to solve, about ${solveTime(rec.kind, n - done)}.`));
      row.append(button("btn btn-solid btn-sm", started ? "Resume solving" : "Start solving", act(() => solveLoop(idOf(rec)))));
      row.append(button("btn btn-quiet btn-sm", "Cancel", act(() => cancelFlow(idOf(rec)))));
    }
  } else if (rec.status === "sealed") {
    card.append(el("p", "qv-status", `All ${n} part${n > 1 ? "s are" : " is"} solved, checked and sealed under your words. Nothing has moved yet; lock the coins to finish.`));
    row.append(button("btn btn-solid btn-sm", "Lock coins", act(() => fundFlow(idOf(rec)))));
    row.append(button("btn btn-quiet btn-sm", "Save backup", act(() => backupFlow(idOf(rec)))));
    row.append(button("btn btn-quiet btn-sm", "Cancel", act(() => cancelFlow(idOf(rec)))));
  } else if (rec.status === "funded") {
    card.append(el("p", "qv-status", out === n ? "Every part has been taken out." : "Locked. Each part comes out with one click, with nothing to compute."));
    const parts = el("div", "qv-parts");
    rec.steps.forEach((s) => {
      const r = el("div", "qv-part");
      r.append(el("span", "qv-k", `Part ${s.k + 1}`), el("span", "qv-v", `${btc.fmt(BigInt(s.slice))} BTC`), el("span", "qv-to", `to ${short(s.hot)}`));
      const id = sentOf(rec, s.k);
      if (id && rec.mined && rec.mined[s.k]) r.append(link("qv-sent", "Mined, view", `https://explorer.opeq.io/tx/${id}?net=${NET.mainnet ? "main" : "signet"}`));
      else if (id) r.append(button("btn btn-quiet btn-sm", isV3(rec.kind) ? "Sent to a miner, check" : "Sent, check", act(() => checkFlow(idOf(rec), s.k))));
      else r.append(button("btn btn-sm", "Take out", act(() => withdrawFlow(idOf(rec), s.k))));
      parts.append(r);
    });
    card.append(parts);
    row.append(link("qv-link", "Locking transaction on mempool.space", `${EXPLORER}/tx/${rec.txid}`));
    if (rec.kit) row.append(button("btn btn-quiet btn-sm", "Save backup", act(() => backupFlow(idOf(rec)))));
  }
  card.append(row);
  return card;
}

function summary(list) {
  if (!list.length) return location.protocol === "chrome-extension:" ? "Lock bitcoin behind hash puzzles. Opens in a tab." : "Lock bitcoin behind hash puzzles.";
  if (list.some((r) => r.status === "solving")) return "A vault is being set up. Open it to continue solving.";
  if (list.some((r) => r.status === "sealed")) return "A vault is solved and ready to lock.";
  let amt = 0n, ready = 0;
  for (const r of list) if (r.status === "funded") for (const s of r.steps) if (!sentOf(r, s.k)) { amt += BigInt(s.slice); ready++; }
  return ready ? `${btc.fmt(amt)} BTC locked, ${ready} part${ready > 1 ? "s" : ""} ready to take out.` : "Every part has been taken out. Open it to set up a new vault.";
}

async function openVaultTab() {
  const url = chrome.runtime.getURL("app.html");
  try { localStorage.setItem("opeq:chain", "btc"); } catch {}
  let moved = false;
  try {
    const open = (await chrome.runtime.getContexts({ contextTypes: ["TAB"] })).filter((c) => (c.documentUrl || "").startsWith(url) && c.tabId >= 0);
    if (open.length) {
      try { localStorage.setItem(GO_KEY, String(Date.now())); } catch {}
      await chrome.tabs.update(open[0].tabId, { active: true });
      if (open[0].windowId >= 0) await chrome.windows.update(open[0].windowId, { focused: true });
      moved = true;
    }
  } catch {}
  if (!moved) await chrome.tabs.create({ url: `${url}#qvault` });
  window.close();
}

function goVault(force) {
  if (!force && location.hash !== "#qvault") return;
  if (location.hash === "#qvault") history.replaceState(null, "", location.pathname);
  const li = document.querySelector('#chain-menu li[data-v="btc"]');
  if (li && li.getAttribute("aria-selected") !== "true") li.click();
  let n = 0;
  const t = setInterval(() => {
    const c = $("bt-qv"), main = $("bt-main");
    if (c && c.offsetParent && main && !main.classList.contains("hidden")) { clearInterval(t); c.scrollIntoView({ behavior: "smooth", block: "start" }); }
    else if (++n > 240) clearInterval(t);
  }, 500);
}

let watchAt = 0, watching = false;
async function watchMined() {
  if (watching || Date.now() - watchAt < 60000 || !ui || !ui.session()) return;
  const waiting = records().filter((r) => r.net === NETNAME && r.status === "funded").flatMap((r) => r.steps.filter((st) => sentOf(r, st.k) && (!(r.mined && r.mined[st.k]) || (r.kit && !(r.gone && r.gone[st.k])))).map((st) => [idOf(r), st.k]));
  if (!waiting.length) return;
  watching = true; watchAt = Date.now();
  let changed = false;
  try {
    const wallet = btc.current && btc.current();
    if (!wallet || !wallet.api) return;
    for (const [id, k] of waiting) {
      const rec = byId(id);
      if (!rec) continue;
      const wasMined = !!(rec.mined && rec.mined[k]);
      if (wasMined && (!rec.kit || (rec.gone && rec.gone[k]))) continue;
      const st = wasMined ? null : await wallet.api.status(sentOf(rec, k), true).catch(() => null);
      if (!wasMined && !(st && st.known && st.confirmed)) continue;
      const gone = await wallet.api.outspent(rec.txid, voutOf(rec, k), true).catch(() => false);
      const cur = byId(id);
      if (!cur || sentOf(cur, k) !== sentOf(rec, k)) continue;
      let upd = false;
      if (!wasMined) { cur.mined = { ...(cur.mined || {}), [k]: Date.now() }; upd = true; }
      if (gone) { cur.gone = { ...(cur.gone || {}), [k]: true }; upd = true; }
      if (upd) { saveRec(cur); changed = true; }
    }
    if (changed) { await persist(); paint(); }
  } catch {} finally { watching = false; }
}
setInterval(() => { const box = $("bt-qv-list"); if (box && box.offsetParent && !document.hidden) watchMined(); }, 30000);

export function paint() {
  if (!ui || !ui.session()) return;
  setTimeout(watchMined, 0);
  const list = records().filter((r) => r.net === NETNAME).reverse();
  say("bt-qv-open-sub", summary(list));
  const box = $("bt-qv-list");
  if (!box) return;
  box.replaceChildren(...list.map(item));
  const show = formOpen || !list.length;
  $("bt-qv-form").classList.toggle("hidden", !show);
  $("bt-qv-new").classList.toggle("hidden", show);
  $("bt-qv-close").classList.toggle("hidden", !list.length);
  estimate();
}

async function prepareFlow() {
  const wallet = await btc.ready();
  const amount = btc.parseBtc($("bt-qv-amt").value);
  const tranches = Number($("bt-qv-n").value);
  const kind = $("bt-qv-level").value;
  const market = await wallet.api.feeRate();
  const feeRate = isV3(kind) ? Math.min(MAX_FEE_RATE, Math.ceil(market * 1.5)) : market;
  const withdrawFeeRate = isV3(kind) ? Math.min(MAX_FEE_RATE, Math.max(10, 2 * market)) : Math.max(2, market);
  if (isV3(kind) && tranches > 5) throw new Error("Maximum vaults take at most 5 parts, so the lock stays within Bitcoin's size limits");
  const s = ui.session();
  wallet.reserved = reserved();
  say("bt-qv-ok", "Checking which vault numbers these words already used...");
  const scan = isV3(kind) ? { maxUsed: -1 } : await QVa.scanVaults(wallet, s.master, {});
  say("bt-qv-ok", "");
  const first = isV3(kind) ? 1_000_000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000_000) : Math.max(nextIndex(), scan.maxUsed + 1);
  const rec = await QVa.prepare(wallet, { master: s.master, firstIndex: first, kind, amount, tranches, feeRate, withdrawFeeRate });
  await QVa.signRecord(s.master, rec);
  const rows = [
    ["Into the vault", `${btc.fmt(amount)} BTC`],
    ["Parts", `${tranches}, each comes back to a fresh address of this wallet`],
    ["Lock fee", `${btc.fmt(BigInt(rec.fee))} BTC (${feeRate} sat/vB)`],
    ["Fee inside each part", `${btc.fmt(BigInt(rec.steps[0].fee))} BTC (${withdrawFeeRate} sat/vB)`],
    ["Security", SHORT[kind]],
    ["Solving", `about ${solveTime(kind, tranches)}`],
  ];
  if (isV3(kind)) rows.push(["Sent through", "MARA Slipstream, a mining pool's public service, because normal nodes do not relay these transactions"]);
  const notes = [
    { text: "Your bitcoin will be locked behind hash puzzles instead of a key. This computer solves the way out of every part first, then seals it under your words. Taking a part out later is instant." },
    { text: "Nothing moves until you press Lock coins at the end. Until then the coins are only held aside, and you can cancel." },
    { text: isV3(kind) ? "Amounts, destinations and fees are fixed now. Maximum vaults are sent straight to a miner, so a stuck withdrawal cannot be sped up from a normal wallet; the fee is set well above today's rate for that reason. Save a backup before locking: Find my vaults cannot rebuild a Maximum vault from the words." : "Amounts and destinations are fixed now. If a part's fee is too low later, add a child transaction from its destination address.", warn: true },
  ];
  if (!(await ui.ask({ tag: tagFor(), title: "Set up a quantum vault", rows, notes }, "Set up"))) return;
  saveRec(rec);
  await persist();
  wallet.reserved = reserved();
  wallet.hold(held());
  formOpen = false;
  ui.log(`bitcoin quantum vault set up: ${tranches} parts, locking transaction ${rec.txid} (not sent yet)`, "ok");
  paint();
  await solveLoop(idOf(rec));
}

async function solveLoop(txid) {
  if (running || starting) throw new Error("another vault is being solved in this tab");
  starting = true;
  try {
    return await withLock(`opeq-qv-solve:${txid}`, (lock) => {
      if (!lock) throw new Error("this vault is being solved in another tab or window of this browser");
      return solveHeld(txid);
    }, { ifAvailable: true });
  } finally { starting = false; }
}

async function solveHeld(txid) {
  const s = ui.session();
  let rec = byId(txid);
  if (!rec || rec.status !== "solving") return;
  await trust(rec, s.master, await btc.ready());
  for (const [k, v] of Object.entries(rec.solved || {})) if (typeof v === "string") rec.solved[k] = await QVa.sealPart(s.master, rec, Number(k), v);
  if (!updateRec(rec)) return;
  const v3 = isV3(rec.kind);
  if (gpu && (gpu instanceof V3Gpu) !== v3) gpu = null;
  if (!gpu) gpu = v3 ? await V3Gpu.create() : await V4Gpu.create();
  const info = gpu.adapter.info || {};
  const name = `${info.vendor || ""} ${info.architecture || info.description || ""}`.trim() || "this graphics card";
  live.gpu = /intel/i.test(info.vendor || "") ? `Using ${name}. If this computer also has an NVIDIA or AMD card, set this browser to "High performance" in Windows Settings, System, Display, Graphics, then restart the browser; it is many times faster.` : `Using ${name}.`;
  live.text = "Starting..."; live.pct = 0;
  running = txid; stop = false;
  paint();
  const n = rec.steps.length, exp = EXPECTED[rec.kind];
  try {
    for (const step of rec.steps) {
      if (rec.wtx[step.k]) continue;
      const b = QVa.vaultFor(s.master, Number.isSafeInteger(step.index) ? step.index : rec.firstIndex + step.k, rec.kind);
      if (v3) gpu.load(b, QVa.template(rec, step.k));
      else gpu.load(b, QVa.template(rec, step.k), BigInt(step.amount));
      const start = (rec.progress && rec.progress[step.k]) || 0;
      const before = solvedCount(rec);
      let last = Date.now();
      const sol = await gpu.solve({
        startNonce: start,
        shouldStop: () => stop,
        onProgress: v3 ? (p) => {
          live.pct = Math.min(99, ((before + Math.min(0.95, (p.stage + 1) / 5)) / n) * 100);
          live.text = `Solving part ${step.k + 1} of ${n}, step ${p.stage + 1} of 4, ${(p.rate / 1e6).toFixed(0)} M tries per second.`;
          const bar = $("bt-qv-bar"); if (bar) bar.style.width = `${live.pct.toFixed(1)}%`;
          say("bt-qv-status", live.text);
          if (Date.now() - last > (globalThis.OPEQ_USB ? 60000 : 15000)) { last = Date.now(); rec.progress = { ...(rec.progress || {}), [step.k]: p.nonce }; if (!updateRec(rec)) stop = true; }
        } : (p) => {
          const tried = start + p.tried;
          const after = n - before - 1;
          const left = (Math.max(0, exp - tried) + exp * after) / p.rate;
          live.pct = Math.min(99, ((before + Math.min(0.95, tried / exp)) / n) * 100);
          live.text = `Solving part ${step.k + 1} of ${n}, ${(p.rate / 1e6).toFixed(0)} M tries per second. ${tried < exp ? `About ${dur(left)} left on average; luck can make it shorter or longer.` : "Taking longer than average for this part, which is normal; it keeps going."}`;
          const bar = $("bt-qv-bar"); if (bar) bar.style.width = `${live.pct.toFixed(1)}%`;
          say("bt-qv-status", live.text);
          if (p.tried > 2e8 && Date.now() - rateAt > 30000) { rateAt = Date.now(); localStorage.setItem(RATE_KEY, String(Math.round(p.rate))); }
          if (Date.now() - last > (globalThis.OPEQ_USB ? 60000 : 15000)) { last = Date.now(); rec.progress = { ...(rec.progress || {}), [step.k]: tried }; if (!updateRec(rec)) stop = true; }
        },
      });
      if (!sol) return;
      const tx = v3 ? Q3.witness(b, sol) : Q4.witness(b, sol);
      QVa.check(rec, s.master, step.k, tx);
      rec = byId(txid);
      if (!rec || rec.status !== "solving") return;
      await QVa.verifyRecord(s.master, rec);
      rec.solved[step.k] = await QVa.sealPart(s.master, rec, step.k, QVa.hexOf(tx));
      rec.wtx = { ...(rec.wtx || {}), [step.k]: txidOf(tx) };
      if (!updateRec(rec)) return;
      ui.log(`bitcoin quantum vault: part ${step.k + 1} solved and checked against Bitcoin's rules`, "ok");
    }
    rec.kit = await QVa.seal(rec, s.master);
    rec.solved = {};
    if (rec.recovered) { rec.status = "funded"; rec.fundedAt = Date.now(); rec.withdrawn = {}; }
    else rec.status = "sealed";
    if (!updateRec(rec)) return;
    await persist();
    say("bt-qv-ok", rec.recovered ? "Solved, checked and sealed. Ready to take out." : "Every part is solved, checked and sealed. Lock the coins to finish.");
  } finally {
    running = null;
    stop = false;
    paint();
  }
}

async function findFlow() {
  const wallet = await btc.ready();
  const s = ui.session();
  const known = new Set();
  for (const r of records()) if (r.kit || r.status === "solving" || r.status === "sealed") r.steps.forEach((st, k) => known.add(`${r.txid}:${voutOf(r, k)}`));
  say("bt-qv-ok", "Looking for vaults made with these words...");
  const scan = await QVa.scanVaults(wallet, s.master, { known, onStep: (i) => say("bt-qv-ok", `Looking for vaults made with these words... ${i + 1}`) });
  const skipped = scan.skipped.map((p) => `${btc.fmt(p.value)} BTC: ${p.why}`);
  const parts = [];
  for (const p of scan.found) {
    try { await QVa.verifyFound(wallet, s.master, p); parts.push(p); } catch (e) { skipped.push(`${btc.fmt(p.value)} BTC: ${e.message}`); }
  }
  say("bt-qv-ok", "");
  if (!parts.length) { say("bt-qv-ok", skipped.length ? `No vault part can be taken out: ${skipped.join("; ")}.` : "No other vault parts were found for these words."); return; }
  const market = Math.max(2, await wallet.api.feeRate());
  const hot = wallet.freshMany(0, parts.length);
  const recs = [], rows = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const cap = Math.floor((Number(p.value) * 0.1) / Q4.WITHDRAW_VBYTES);
    if (cap < 1) { skipped.push(`${btc.fmt(p.value)} BTC: too small to pay its withdrawal fee`); continue; }
    const rate = Math.min(market, cap);
    try {
      const r = QVa.recovered(wallet, s.master, p, hot[i].address, rate, Number.isSafeInteger(hot[i].index) ? hot[i].index : null);
      await QVa.signRecord(s.master, r);
      recs.push(r);
      rows.push([`Part ${recs.length}`, `${btc.fmt(p.value)} BTC, ${SHORT[p.kind]}, fee inside ${btc.fmt(BigInt(r.steps[0].fee))} BTC (${rate} sat/vB)${p.confirmed ? "" : ", not confirmed yet"}`]);
    } catch (e) { skipped.push(`${btc.fmt(p.value)} BTC: ${e.message}`); }
  }
  if (!recs.length) { say("bt-qv-ok", `No vault part can be taken out: ${skipped.join("; ")}.`); return; }
  if (skipped.length) rows.push(["Skipped", skipped.join("; ")]);
  const secs = recs.reduce((n, r) => n + EXPECTED[r.kind] / rateOf(), 0);
  rows.push(["Solving", `about ${dur(secs)} ${measured() ? "on this computer" : "on a typical laptop graphics card"}`]);
  const notes = [
    { text: "These vault parts were made with your words, but this wallet has no solved withdrawals for them, for example because the vault was set up in another browser. Each part is solved again on this graphics card." },
    { text: "Each part will come out to a fresh address of this wallet. If the other browser still has this vault, do not take the same part out from both.", warn: true },
  ];
  if (!(await ui.ask({ tag: tagFor(), title: `Found ${recs.length} vault part${recs.length > 1 ? "s" : ""}`, rows, notes }, "Solve them"))) return;
  for (const r of recs) saveRec(r);
  await persist();
  wallet.hold(held());
  ui.log(`bitcoin quantum vault: ${recs.length} part${recs.length > 1 ? "s" : ""} found from the words`, "ok");
  for (const r of recs) {
    await solveLoop(idOf(r));
    const now = byId(idOf(r));
    if (now && now.status === "solving") break;
  }
}

async function backupFlow(txid) {
  const first = byId(txid);
  if (!first || !first.kit) throw new Error("this vault has no sealed withdrawals to back up yet");
  await trust(first, ui.session().master, await btc.ready());
  const rec = byId(txid);
  if (!(await ui.ask({ tag: tagFor(), title: "Save a vault backup", rows: [["Vault", `${btc.fmt(rec.steps.reduce((n, st) => n + BigInt(st.amount), 0n))} BTC in ${rec.steps.length} part${rec.steps.length > 1 ? "s" : ""}`]], notes: [
    { text: "The file holds this vault's solved withdrawals, encrypted under your 24 words, and its record signed with a key from them. Load it on another device that has the same words and the parts can be taken out at once, with nothing to solve again." },
    { text: isV3(rec.kind) ? "For a Maximum vault this file is the only way to take the coins out on another device: Find my vaults cannot rebuild it from the words. Keep it safe and private." : "Without the file, Find my vaults can still bring the coins back from the words, but it has to solve every part again. The file also shows which addresses are yours, so keep it private.", warn: true },
  ] }, "Save"))) return;
  const { progress, solved, ...keep } = rec;
  const file = { format: "OPEQ quantum vault backup v1", network: rec.net, created: new Date().toISOString(), record: keep };
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `opeq-quantum-vault-${String(rec.txid).slice(0, 8)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  const cur = byId(txid);
  if (cur) { cur.backedUp = Date.now(); saveRec(cur); await persist(); }
  say("bt-qv-ok", "Vault backup saved.");
}

function pickFile() {
  return new Promise((res) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.addEventListener("change", () => res(input.files && input.files[0] ? input.files[0] : null), { once: true });
    input.click();
  });
}

const KEEP = ["v", "id", "kind", "net", "firstIndex", "txid", "created", "recovered", "fee", "change", "steps", "inputs", "outputs", "mac", "kit", "wtx"];
const STEP_KEEP = ["k", "index", "vout", "amount", "slice", "fee", "hot", "hotIndex"];

function cleanRecord(r) {
  if (!r || typeof r !== "object" || !Array.isArray(r.steps) || !r.steps.length || r.steps.length > 10 || !Array.isArray(r.outputs) || !(Array.isArray(r.inputs) || r.recovered)) throw new Error("this file is not an OPEQ vault backup");
  if (typeof r.txid !== "string" || !/^[0-9a-f]{64}$/.test(r.txid) || !QVa.KINDS[r.kind] || typeof r.mac !== "string" || !r.kit || typeof r.kit !== "object") throw new Error("this file is not an OPEQ vault backup");
  const out = {};
  for (const k of KEEP) if (Object.prototype.hasOwnProperty.call(r, k)) out[k] = r[k];
  out.steps = r.steps.map((st) => { const o = {}; for (const k of STEP_KEEP) if (Object.prototype.hasOwnProperty.call(st, k)) o[k] = st[k]; return o; });
  if (!Array.isArray(out.inputs)) out.inputs = [];
  return out;
}

async function restoreFlow() {
  const f = await pickFile();
  if (!f) return;
  if (f.size > 2_000_000) throw new Error("this file is too large to be an OPEQ vault backup");
  let file;
  try { file = JSON.parse(await f.text()); } catch { throw new Error("this file is not an OPEQ vault backup"); }
  if (!file || file.format !== "OPEQ quantum vault backup v1") throw new Error("this file is not an OPEQ vault backup");
  const rec = cleanRecord(file.record);
  if (rec.net !== NETNAME || file.network !== NETNAME) throw new Error(`this backup is for ${file.network === "main" ? "Bitcoin mainnet" : "a test network"}, not this one`);
  const s = ui.session();
  const wallet = await btc.ready();
  if (!(await QVa.verifyRecord(s.master, rec))) throw new Error("this backup is not signed by these words");
  await trust(rec, s.master, wallet);
  const back = await QVa.open(rec.kit, s.master);
  if (back.fundingTxid !== rec.txid || back.withdrawals.length !== rec.steps.length) throw new Error("the sealed withdrawals in this backup do not match its vault");
  rec.steps.forEach((st, k) => {
    const w = back.withdrawals[k];
    if (!w) throw new Error("the sealed withdrawals in this backup do not match its vault");
    QVa.check(rec, s.master, k, L.parseTx(L.unhex(w.hex)));
  });
  rec.wtx = Object.fromEntries(back.withdrawals.map((w, k) => [k, w.txid]));
  rec.solved = {};
  rec.withdrawn = {};
  rec.sent = {};
  const have = byId(idOf(rec));
  if (have && (have.kit || have.status !== "solving")) { say("bt-qv-ok", "This vault is already in this wallet."); return; }
  rec.status = rec.recovered || (await onChain(rec, s.master, wallet)) ? "funded" : "sealed";
  if (rec.status === "funded") rec.fundedAt = Date.now();
  const busy = await solvingNow();
  const mine = new Set(outpointsOf(rec));
  const list = records();
  const again = list.find((r) => idOf(r) === idOf(rec));
  if (again && (again.kit || again.status !== "solving")) { say("bt-qv-ok", "This vault is already in this wallet."); return; }
  if (running === idOf(rec) || busy.has(idOf(rec))) throw new Error("this vault is being solved right now; pause that first, then load the backup");
  const drop = [];
  for (const r of list) {
    if (idOf(r) === idOf(rec)) continue;
    if (!outpointsOf(r).some((o) => mine.has(o))) continue;
    if (rec.recovered || !r.recovered) throw new Error("this vault is already in this wallet under another entry; this backup is not needed");
    if (r.steps.some((st, j) => sentOf(r, j))) throw new Error("a part of this vault was already taken out through a vault found from the words; this backup is not needed");
    if (running === idOf(r) || busy.has(idOf(r))) throw new Error("a part of this vault is being solved again right now; pause that first");
    drop.push(idOf(r));
  }
  const keep = list.filter((r) => !drop.includes(idOf(r)) && idOf(r) !== idOf(rec));
  keep.push(rec);
  saveAll(keep);
  await persist();
  if (!byId(idOf(rec))) throw new Error("the backup could not be saved in this browser");
  wallet.reserved = reserved();
  wallet.hold(held());
  ui.log(`bitcoin quantum vault loaded from a backup: ${rec.txid}`, "ok");
  say("bt-qv-ok", rec.status === "funded" ? "Vault loaded. Its parts can be taken out with nothing to solve." : "Vault loaded. Lock the coins to finish, or cancel it.");
  paint();
}

async function cancelFlow(txid) {
  if (running === txid) throw new Error("pause solving first");
  const cur = byId(txid);
  if (cur && cur.lockSent && cur.status === "sealed" && !(await onChain(cur, ui.session().master, await btc.ready()))) {
    if (!(await ui.ask({ tag: tagFor(), title: "The lock was sent before", rows: [["Sent", new Date(cur.lockSent).toLocaleString()]], notes: [{ text: "This vault's lock was handed to the network or a miner earlier, and no server knows it now. If it was dropped, cancelling is safe. If a miner still holds it and mines it later, the coins land in the vault and this record is the only way to take them out.", warn: true }] }, "Cancel anyway"))) return;
  }
  if (cur && cur.status === "sealed" && (await onChain(cur, ui.session().master, await btc.ready()))) {
    cur.status = "funded"; cur.fundedAt = cur.fundedAt || Date.now(); cur.withdrawn = cur.withdrawn || {};
    saveRec(cur); await persist(); paint();
    throw new Error("these coins are already locked in the vault, so the vault cannot be cancelled; take the parts out instead");
  }
  if (!(await ui.ask({ tag: tagFor(), title: "Cancel this vault", rows: [], notes: [{ text: "Nothing was sent. The coins held aside go back to your balance and the solved work is discarded." }] }, "Cancel vault"))) return;
  saveAll(records().filter((r) => idOf(r) !== txid));
  const wallet = await btc.ready();
  wallet.reserved = reserved();
  paint();
  await btc.refresh();
}

async function fundFlow(txid) {
  const s = ui.session();
  const rec = byId(txid);
  if (!rec || rec.status !== "sealed") return;
  const walletT = await btc.ready();
  await trust(rec, s.master, walletT);
  if (isV3(rec.kind) && !rec.backedUp) {
    await backupFlow(txid);
    const now = byId(txid);
    if (!now || !now.backedUp) return;
    Object.assign(rec, { backedUp: now.backedUp });
  }
  if (await onChain(rec, s.master, walletT)) {
    rec.status = "funded"; rec.fundedAt = rec.fundedAt || Date.now(); rec.withdrawn = rec.withdrawn || {};
    saveRec(rec); await persist(); paint();
    say("bt-qv-ok", "These coins were already locked in the vault.");
    return;
  }
  if (!isV3(rec.kind)) {
    for (const st of rec.steps) {
      const idx = Number.isSafeInteger(st.index) ? st.index : rec.firstIndex + st.k;
      const a = await walletT.api.address(QVa.vaultAddress(s.master, idx, rec.kind, rec.net), !walletT.api.test);
      if (a.funded > 0) throw new Error("a vault address of this vault already received coins (the same words were used elsewhere); nothing was sent. Use Find vaults to take those coins out");
    }
  }
  const back = await QVa.open(rec.kit, s.master);
  if (back.fundingTxid !== rec.txid || back.withdrawals.length !== rec.steps.length) throw new Error("the sealed withdrawals do not match this vault");
  rec.steps.forEach((st) => {
    const w = back.withdrawals[st.k];
    if (!w || w.txid !== rec.wtx[st.k]) throw new Error("the sealed withdrawals do not match this vault");
    QVa.check(rec, s.master, st.k, L.parseTx(L.unhex(w.hex)));
  });
  const wallet = await btc.ready();
  wallet.reserved = new Set([...reserved()].filter((o) => !rec.inputs.some((i) => `${i.txid}:${i.vout}` === o)));
  const plan = await QVa.fundingPlan(wallet, rec);
  const hidden = isV3(rec.kind) || (NET.mainnet && btc.alarm && btc.alarm());
  const lockNote = isV3(rec.kind) ? "This goes straight to MARA Slipstream, a mining pool's public service, because normal nodes do not relay it. It confirms when that pool mines a block, often within a few hours. After it, your bitcoin can only leave through the solved parts."
    : hidden ? "The quantum alarm is on, so this goes privately to MARA Slipstream instead of the public network, and its keys are not shown in the mempool. It confirms when that pool mines a block, often within a few hours. After it, your bitcoin can only leave through the solved parts."
    : "This sends a normal transaction. After it, your bitcoin can only leave through the solved parts.";
  if (!(await ui.ask({ tag: tagFor(), title: `Lock ${btc.fmt(plan.send)} BTC in the vault`, rows: [["Lock fee", `${btc.fmt(plan.fee)} BTC`], ["Parts ready", String(rec.steps.length)]], notes: [{ text: lockNote }] }, "Lock coins"))) { wallet.reserved = reserved(); return; }
  const tx = wallet.sign(plan);
  if (tx.txid !== rec.txid) throw new Error("the signed funding differs from the solved one; nothing was sent");
  rec.lockSent = Date.now();
  saveRec(rec);
  await persist();
  try { await wallet.broadcast(tx, { private: hidden }); }
  catch (e) {
    if (e.refused && !hidden && (await txKnown(wallet, tx.txid).then((k) => !k.known && k.definite, () => false))) {
      wallet.forget(tx.txid);
      const cur = byId(txid);
      if (cur) { delete cur.lockSent; saveRec(cur); }
      await persist().catch(() => {});
      wallet.reserved = reserved();
    }
    throw e;
  }
  rec.status = "funded"; rec.fundedAt = Date.now(); rec.withdrawn = {};
  saveRec(rec);
  await persist();
  wallet.reserved = reserved();
  ui.log(`bitcoin quantum vault locked: ${tx.txid}`, "ok");
  say("bt-qv-ok", "Coins locked in the vault.");
  paint();
  await btc.refresh();
}

async function checkFlow(txid, k) {
  const s = ui.session();
  const rec = byId(txid);
  if (!rec) return;
  const wallet = await btc.ready();
  const id = sentOf(rec, k);
  const st = await txKnown(wallet, id);
  if (st.known && st.confirmed) {
    const sure = await wallet.api.status(id, true).catch(() => null);
    if (!(sure && sure.known && sure.confirmed)) { say("bt-qv-ok", `Part ${k + 1} is waiting for every server to see it in a block.`); return; }
    rec.mined = { ...(rec.mined || {}), [k]: Date.now() };
    if (await wallet.api.outspent(rec.txid, voutOf(rec, k), true).catch(() => false)) rec.gone = { ...(rec.gone || {}), [k]: true };
    saveRec(rec); await persist(); paint();
    say("bt-qv-ok", `Part ${k + 1} is mined.`);
    return;
  }
  if (st.known) { say("bt-qv-ok", `Part ${k + 1} is waiting for a block.`); return; }
  if (!st.definite) throw new Error("could not reach the Bitcoin servers; try again in a minute");
  if (!rec.kit) throw new Error("this part is not known to any server and its sealed withdrawal is no longer here; load a backup to send it again");
  await trust(rec, s.master, wallet);
  const back = await QVa.open(rec.kit, s.master);
  const w = back.withdrawals[k];
  if (!w || w.txid !== rec.wtx[k]) throw new Error("the sealed withdrawal does not match this vault part");
  if (!(await ui.ask({ tag: tagFor(), title: `Send part ${k + 1} again`, rows: [["Transaction", w.txid, true]], notes: [{ text: "No server knows this withdrawal any more, so it was dropped. This sends the same signed withdrawal again; nothing is solved or signed anew." }] }, "Send again"))) return;
  if (isV3(rec.kind)) await new Slipstream().submit(w.hex, w.txid);
  else { const got = await wallet.api.broadcast(w.hex); if (got !== w.txid) throw new Error("the network service reported a different transaction id"); }
  say("bt-qv-ok", `Part ${k + 1} sent again.`);
}

async function withdrawFlow(txid, k) {
  const s = ui.session();
  const rec = byId(txid);
  if (!rec || rec.status !== "funded") return;
  await trust(rec, s.master, await btc.ready());
  const back = await QVa.open(rec.kit, s.master);
  const w = back.withdrawals[k];
  const st = rec.steps[k];
  if (back.fundingTxid !== rec.txid || !w || w.txid !== rec.wtx[k]) throw new Error("the sealed withdrawal does not match this vault part; nothing was sent");
  QVa.check(rec, s.master, k, L.parseTx(L.unhex(w.hex)));
  if (sentOf(rec, k)) throw new Error("this part was already taken out");
  const outpoint = `${rec.txid}:${voutOf(rec, k)}`;
  for (const r of records()) {
    if (idOf(r) === idOf(rec)) continue;
    r.steps.forEach((x, j) => { if (`${r.txid}:${voutOf(r, j)}` === outpoint && sentOf(r, j)) throw new Error("this vault part was already taken out through another vault entry in this wallet; follow that one"); });
  }
  if (!(await ui.ask({ tag: tagFor(), title: `Take out part ${k + 1}, ${btc.fmt(BigInt(st.slice))} BTC`, rows: [["To your address", st.hot, true], ["Fee already inside", `${btc.fmt(BigInt(st.fee))} BTC`]], notes: [{ text: isV3(rec.kind) ? "This part was solved and sealed at setup, so nothing is computed now. It goes straight to MARA Slipstream and confirms when that pool mines a block, often within a few hours." : (rec.recovered ? "This part was solved again when it was found, so nothing is computed now." : "This part was solved and sealed at setup, so nothing is computed now.") }] }, "Take out"))) return;
  const wallet = await btc.ready();
  const id = w.txid;
  await withLock(`opeq-qv-out:${outpoint}`, async () => {
    const cur = byId(txid);
    if (!cur || cur.status !== "funded") throw new Error("this vault changed in another tab; nothing was sent");
    if (sentOf(cur, k)) throw new Error("this part was already taken out");
    for (const r of records()) {
      if (idOf(r) === idOf(cur)) continue;
      r.steps.forEach((x, j) => { if (`${r.txid}:${voutOf(r, j)}` === outpoint && sentOf(r, j)) throw new Error("this vault part was already taken out through another vault entry in this wallet; follow that one"); });
    }
    const seen = await txKnown(wallet, id);
    if (!seen.known) {
      let spent;
      try { spent = await wallet.api.outspent(cur.txid, voutOf(cur, k), false, true); }
      catch { throw new Error("could not check whether this vault part is still locked; try again in a minute"); }
      if (spent) throw new Error("this vault part was already spent by another transaction (the same words may be used in another browser); nothing was sent");
      if (isV3(cur.kind)) await new Slipstream().submit(w.hex, w.txid);
      else if ((await wallet.api.broadcast(w.hex)) !== w.txid) throw new Error("the network service reported a different transaction id");
    }
    cur.withdrawn = { ...(cur.withdrawn || {}), [k]: Date.now() };
    cur.sent = { ...(cur.sent || {}), [k]: id };
    saveRec(cur);
    await persist();
  });
  ui.log(`bitcoin quantum vault part ${k + 1} taken out: ${id}`, "ok");
  say("bt-qv-ok", `Part ${k + 1} sent.`);
  paint();
}

export function init(u, b) {
  ui = u; btc = b;
  if ($("bt-qv-open")) {
    if (location.protocol !== "chrome-extension:") $("bt-qv-open").addEventListener("click", () => document.dispatchEvent(new CustomEvent("opeq:qvault")));
    else $("bt-qv-open").addEventListener("click", () => { openVaultTab().catch(() => {}); });
  }
  if (!$("bt-qv")) return;
  setTimeout(() => goVault(false), 0);
  const level = $("bt-qv-level");
  if (NET.mainnet && V3_MAINNET) for (const [v, t] of [["v3-124", "Maximum, 124-bit (sent to a miner directly)"], ["v3-132", "Maximum, 132-bit (sent to a miner directly)"], ["v3-140", "Maximum, 140-bit (sent to a miner directly)"]]) { const o = el("option", null, t); o.value = v; level.append(o); }
  if (!NET.mainnet) { const o = el("option", null, "Test level, minutes (test network only)"); o.value = "v4c-test"; level.append(o); }
  $("bt-qv-go").addEventListener("click", act(prepareFlow));
  $("bt-qv-new").addEventListener("click", () => { formOpen = true; paint(); $("bt-qv-amt").focus(); });
  $("bt-qv-find").addEventListener("click", act(findFlow));
  if ($("bt-qv-load")) $("bt-qv-load").addEventListener("click", act(restoreFlow));
  $("bt-qv-close").addEventListener("click", () => { formOpen = false; paint(); });
  for (const id of ["bt-qv-n", "bt-qv-level"]) $(id).addEventListener("change", estimate);
  document.addEventListener("opeq:pause", () => { if (running) stop = true; });
  window.addEventListener("storage", (e) => {
    if (e.key === GO_KEY) goVault(true);
    else if (e.key && e.key.startsWith("opeq:btc-qvaults:")) {
      const w = btc.current && btc.current();
      if (w) { w.reserved = reserved(); w.hold(held()); }
      paint();
    }
  });
}
