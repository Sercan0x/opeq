import * as QVa from "./lib/qvault.js";
import { V4Gpu } from "./lib/qv4gpu.js";
import * as Q4 from "./lib/qv4.js";
import * as L from "./lib/legacy.js";
import { txid as txidOf } from "./lib/quantum.js";
import { NET } from "./net.js";

const $ = (id) => document.getElementById(id);
const NETNAME = NET.mainnet ? "main" : "signet";
const EXPLORER = NET.mainnet ? "https://mempool.space" : "https://mempool.space/signet";
const EXPECTED = { "v4-88": 2 ** 42.6, "v4-96": 2 ** 50.6, "v4-test": 2 ** 22, "v4-unit": 2 ** 14 };
const LABEL = { "v4-88": "88-bit", "v4-96": "96-bit", "v4-test": "test level", "v4-unit": "unit test" };
let ui = null, btc = null, gpu = null, running = null, stop = false;

const readJson = (k, f) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v === null ? f : v; } catch { return f; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const storeKey = () => { const s = ui.session(); return s ? `opeq:btc-qvaults:${NETNAME}:${s.id}` : null; };
const records = () => { const k = storeKey(); return k ? readJson(k, []) : []; };
const saveAll = (list) => { const k = storeKey(); if (k) writeJson(k, list); };
const saveRec = (rec) => { const list = records(); const i = list.findIndex((r) => r.txid === rec.txid); if (i < 0) list.push(rec); else list[i] = rec; saveAll(list); };
const nextIndex = () => records().reduce((n, r) => Math.max(n, r.firstIndex + r.steps.length), 0);
export const reserved = () => QVa.reservedOutpoints(records());

const dur = (sec) => (sec < 120 ? `${Math.round(sec)} seconds` : sec < 7200 ? `${Math.round(sec / 60)} minutes` : sec < 172800 ? `${(sec / 3600).toFixed(1)} hours` : `${(sec / 86400).toFixed(1)} days`);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

function statusText(rec) {
  const total = BigInt(rec.steps.reduce((n, s) => n + BigInt(s.amount), 0n));
  const solved = Object.keys(rec.solved).length;
  const head = `${btc.fmt(total)} BTC in ${rec.steps.length} withdrawal${rec.steps.length > 1 ? "s" : ""}, ${LABEL[rec.kind]}`;
  if (rec.status === "solving") return `${head}. Solving ${solved}/${rec.steps.length}; the funding coins are held for this vault.`;
  if (rec.status === "sealed") return `${head}. Every withdrawal is solved and sealed under your words. Fund the vault to lock the coins.`;
  if (rec.status === "funded") return `${head}. Funded. Each withdrawal below is ready and needs no computation.`;
  return head;
}

export function paint() {
  const box = $("bt-qv-list");
  if (!box || !ui.session()) return;
  box.replaceChildren();
  for (const rec of records().filter((r) => r.net === NETNAME)) {
    const card = el("div", "qv-item");
    card.append(el("p", "hint", statusText(rec)));
    const row = el("div", "row");
    if (rec.status === "solving") {
      const b = el("button", "btn btn-sm", running === rec.txid ? "Pause" : "Solve on this computer");
      b.type = "button";
      b.addEventListener("click", () => (running === rec.txid ? (stop = true) : ui.guard("bt-err", "bt-ok", () => solveLoop(rec.txid))));
      row.append(b);
      const c = el("button", "btn btn-quiet btn-sm", "Cancel");
      c.type = "button";
      c.addEventListener("click", () => ui.guard("bt-err", "bt-ok", () => cancelFlow(rec.txid)));
      row.append(c);
    } else if (rec.status === "sealed") {
      const b = el("button", "btn btn-solid btn-sm", "Fund vault");
      b.type = "button";
      b.addEventListener("click", () => ui.guard("bt-err", "bt-ok", () => fundFlow(rec.txid)));
      row.append(b);
    } else if (rec.status === "funded") {
      rec.steps.forEach((s) => {
        const sentId = (rec.sent && rec.sent[s.k]) || (rec.withdrawn && rec.withdrawn[s.k] && rec.solved[s.k] ? txidOf(L.parseTx(L.unhex(rec.solved[s.k]))) : null);
        if (sentId) {
          const a = el("a", "btn btn-quiet btn-sm", `Withdrawal ${s.k + 1} on mempool.space`);
          a.href = `${EXPLORER}/tx/${sentId}`; a.target = "_blank"; a.rel = "noopener noreferrer";
          row.append(a);
          return;
        }
        const done = rec.withdrawn && rec.withdrawn[s.k];
        const b = el("button", done ? "btn btn-quiet btn-sm" : "btn btn-sm", done ? `Withdrawal ${s.k + 1} sent` : `Withdraw ${btc.fmt(BigInt(s.slice))} BTC`);
        b.type = "button"; b.disabled = !!done;
        if (!done) b.addEventListener("click", () => ui.guard("bt-err", "bt-ok", () => withdrawFlow(rec.txid, s.k)));
        row.append(b);
      });
      const a = el("a", "btn btn-quiet btn-sm", "Funding on mempool.space");
      a.href = `${EXPLORER}/tx/${rec.txid}`; a.target = "_blank"; a.rel = "noopener noreferrer";
      row.append(a);
    }
    card.append(row);
    box.append(card);
  }
}

async function prepareFlow() {
  const wallet = await btc.ready();
  const amount = btc.parseBtc($("bt-qv-amt").value);
  const tranches = Number($("bt-qv-n").value);
  const kind = $("bt-qv-level").value;
  const feeRate = await wallet.api.feeRate();
  const withdrawFeeRate = Math.max(2, feeRate);
  const s = ui.session();
  wallet.reserved = reserved();
  const rec = await QVa.prepare(wallet, { master: s.master, firstIndex: nextIndex(), kind, amount, tranches, feeRate, withdrawFeeRate });
  const rows = [["Into the vault", `${btc.fmt(amount)} BTC`], ["Withdrawals", `${tranches}, each to a fresh address of this wallet`], ["Funding fee", `${btc.fmt(BigInt(rec.fee))} BTC (${feeRate} sat/vB)`], ["Fee inside each withdrawal", `${btc.fmt(BigInt(rec.steps[0].fee))} BTC (${withdrawFeeRate} sat/vB)`], ["Security", LABEL[kind]]];
  const notes = [
    { text: "Your bitcoin is locked behind hash puzzles instead of a key. Every withdrawal is solved on this computer's graphics card before any coin moves, then sealed under your words. Withdrawing later is instant." },
    { text: `Solving takes about ${dur(EXPECTED[kind] / 7e8)} on a laptop graphics card, longer on weaker ones. Keep this tab open; you can pause and resume. The coins listed above are held for the vault until it is funded.` },
    { text: "Amounts and destinations are fixed now. If a withdrawal's fee is too low later, add a child transaction from its destination address.", warn: true },
  ];
  if (!(await ui.ask({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds", title: "Prepare a quantum vault", rows, notes }, "Prepare"))) return;
  saveRec(rec);
  wallet.reserved = reserved();
  ui.log(`bitcoin quantum vault prepared: ${tranches} withdrawals, funding ${rec.txid} (not sent yet)`, "ok");
  paint();
  await solveLoop(rec.txid);
}

async function solveLoop(txid) {
  if (running) throw new Error("another vault is being solved in this tab");
  const s = ui.session();
  let rec = records().find((r) => r.txid === txid);
  if (!rec || rec.status !== "solving") return;
  if (!gpu) gpu = await V4Gpu.create();
  const info = gpu.adapter.info || {};
  const name = `${info.vendor || ""} ${info.architecture || info.description || ""}`.trim() || "this graphics card";
  $("bt-qv-gpu").textContent = /intel/i.test(info.vendor || "") ? `Using ${name}. If this computer also has an NVIDIA or AMD card, set this browser to "High performance" in Windows Settings, System, Display, Graphics, then restart the browser; it is many times faster.` : `Using ${name}.`;
  running = txid; stop = false;
  $("bt-qv-run").classList.remove("hidden");
  paint();
  try {
    for (const step of rec.steps) {
      if (rec.solved[step.k]) continue;
      const b = QVa.vaultFor(s.master, rec.firstIndex + step.k, rec.kind);
      gpu.load(b, QVa.template(rec, step.k), BigInt(step.amount));
      const start = (rec.progress && rec.progress[step.k]) || 0;
      let last = Date.now();
      const sol = await gpu.solve({
        startNonce: start,
        shouldStop: () => stop,
        onProgress: (p) => {
          const left = Math.max(0, EXPECTED[rec.kind] - (start + p.tried)) / p.rate;
          $("bt-qv-bar").style.width = `${Math.min(99, ((start + p.tried) / EXPECTED[rec.kind]) * 100).toFixed(1)}%`;
          $("bt-qv-status").textContent = `Withdrawal ${step.k + 1} of ${rec.steps.length}: ${(p.rate / 1e6).toFixed(0)} M tries per second, about ${dur(left)} left on average (it can be shorter or longer).`;
          if (Date.now() - last > 15000) { last = Date.now(); rec.progress = { ...(rec.progress || {}), [step.k]: start + p.tried }; saveRec(rec); }
        },
      });
      if (!sol) { $("bt-qv-status").textContent = "Paused. Resume any time; the search continues where it stopped."; return; }
      const tx = Q4.witness(b, sol);
      QVa.check(rec, s.master, step.k, tx);
      rec = records().find((r) => r.txid === txid);
      rec.solved[step.k] = QVa.hexOf(tx);
      saveRec(rec);
      ui.log(`bitcoin quantum vault: withdrawal ${step.k + 1} solved and checked against Bitcoin's rules`, "ok");
      paint();
    }
    rec.kit = await QVa.seal(rec, s.master);
    rec.status = "sealed";
    saveRec(rec);
    $("bt-ok").textContent = "every withdrawal is solved, checked and sealed; you can fund the vault";
  } finally {
    running = null;
    $("bt-qv-run").classList.add("hidden");
    paint();
  }
}

async function cancelFlow(txid) {
  if (running === txid) throw new Error("pause solving first");
  if (!(await ui.ask({ tag: NET.mainnet ? "Bitcoin mainnet" : "Bitcoin signet", title: "Cancel this vault", rows: [["Funding", txid, true]], notes: [{ text: "Nothing was sent. The held coins go back to your balance and the solved work is discarded." }] }, "Cancel vault"))) return;
  saveAll(records().filter((r) => r.txid !== txid));
  const wallet = await btc.ready();
  wallet.reserved = reserved();
  paint();
  await btc.refresh();
}

async function fundFlow(txid) {
  const s = ui.session();
  const rec = records().find((r) => r.txid === txid);
  if (!rec || rec.status !== "sealed") return;
  const back = await QVa.open(rec.kit, s.master);
  if (back.fundingTxid !== rec.txid || back.withdrawals.length !== rec.steps.length) throw new Error("the sealed withdrawals do not match this vault");
  rec.steps.forEach((st) => { if (back.withdrawals[st.k].hex !== rec.solved[st.k]) throw new Error("the sealed withdrawals do not match this vault"); });
  const wallet = await btc.ready();
  wallet.reserved = new Set([...reserved()].filter((o) => !rec.inputs.some((i) => `${i.txid}:${i.vout}` === o)));
  const plan = await QVa.fundingPlan(wallet, rec);
  if (!(await ui.ask({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds", title: `Fund the vault with ${btc.fmt(plan.send)} BTC`, rows: [["Funding fee", `${btc.fmt(plan.fee)} BTC`], ["Withdrawals ready", String(rec.steps.length)]], notes: [{ text: "This sends a normal transaction. After it confirms, your bitcoin can only leave through the solved withdrawals." }] }, "Fund"))) { wallet.reserved = reserved(); return; }
  const tx = wallet.sign(plan);
  if (tx.txid !== rec.txid) throw new Error("the signed funding differs from the solved one; nothing was sent");
  await wallet.broadcast(tx, { private: false });
  rec.status = "funded"; rec.fundedAt = Date.now(); rec.withdrawn = {};
  saveRec(rec);
  wallet.reserved = reserved();
  ui.log(`bitcoin quantum vault funded: ${tx.txid}`, "ok");
  $("bt-ok").textContent = "vault funded";
  paint();
  await btc.refresh();
}

async function withdrawFlow(txid, k) {
  const s = ui.session();
  const rec = records().find((r) => r.txid === txid);
  if (!rec || rec.status !== "funded") return;
  const back = await QVa.open(rec.kit, s.master);
  const w = back.withdrawals[k];
  const st = rec.steps[k];
  if (!(await ui.ask({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds", title: `Withdraw ${btc.fmt(BigInt(st.slice))} BTC`, rows: [["To your address", st.hot, true], ["Fee already inside", `${btc.fmt(BigInt(st.fee))} BTC`]], notes: [{ text: "This withdrawal was solved and sealed at setup, so nothing is computed now." }] }, "Withdraw"))) return;
  const wallet = await btc.ready();
  const id = await wallet.api.broadcast(w.hex);
  if (id !== w.txid) throw new Error("the network service reported a different transaction id");
  rec.withdrawn = { ...(rec.withdrawn || {}), [k]: Date.now() };
  rec.sent = { ...(rec.sent || {}), [k]: id };
  saveRec(rec);
  ui.log(`bitcoin quantum vault withdrawal ${k + 1} sent: ${id}`, "ok");
  $("bt-ok").textContent = "withdrawal sent";
  paint();
}

export function init(u, b) {
  ui = u; btc = b;
  if (!$("bt-qv")) return;
  const level = $("bt-qv-level");
  if (!NET.mainnet) { const o = el("option", null, "test level, minutes (test network only)"); o.value = "v4-test"; level.append(o); }
  $("bt-qv-go").addEventListener("click", () => ui.guard("bt-err", "bt-ok", prepareFlow));
  $("bt-qv-stop").addEventListener("click", () => { stop = true; });
  window.addEventListener("storage", (e) => { if (e.key && e.key.startsWith("opeq:btc-qvaults:")) paint(); });
}
