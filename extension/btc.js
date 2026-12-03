import { BtcWallet, Slipstream, NETWORKS } from "./lib/bitcoin.js";
import * as TW from "./lib/tripwire.js";
import { NET } from "./net.js";

const $ = (id) => document.getElementById(id);
const NETNAME = NET.mainnet ? "main" : "signet";
const EXPLORER = NET.mainnet ? "https://mempool.space" : "https://mempool.space/signet";
const FORGET_AFTER = 3 * 86400000;
let ui = null, wallet = null, vault = null, loading = null;

const hide = (id, on) => $(id).classList.toggle("hidden", on);
export const fmt = (sats) => {
  const s = sats.toString().padStart(9, "0");
  return `${s.slice(0, -8)}.${s.slice(-8)}`.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
};
export function parseBtc(text) {
  const t = String(text).trim();
  if (!/^\d{1,8}(\.\d{1,8})?$/.test(t)) throw new Error("enter an amount like 0.001 (at most 8 decimals)");
  const [w, f = ""] = t.split(".");
  return BigInt(w) * 100000000n + BigInt((f + "00000000").slice(0, 8));
}

const pendKey = (id) => `opeq:btc-pending:${NETNAME}:${id}`;
function loadPending(id) {
  try { const v = JSON.parse(localStorage.getItem(pendKey(id)) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function savePending(id, list) {
  try { localStorage.setItem(pendKey(id), JSON.stringify(list)); } catch {}
}

const TRIP_KEY = `opeq:btc-tripwire:${NETNAME}`;
let trip = null;
function loadTrip() { try { const v = JSON.parse(localStorage.getItem(TRIP_KEY) || "null"); return v && typeof v.at === "number" ? v : null; } catch { return null; } }
export const alarm = () => !!(trip && trip.level === "alarm");

async function tripwire(force) {
  trip = trip || loadTrip();
  if (force || !trip || Date.now() - trip.at > TW.CHECK_EVERY) {
    const fresh = await TW.check(wallet.api, NETNAME).catch(() => null);
    if (fresh && !(fresh.errors && fresh.level === "none" && trip)) {
      trip = trip && trip.level === "alarm" && fresh.level !== "alarm" ? { ...trip, at: fresh.at } : fresh;
      try { localStorage.setItem(TRIP_KEY, JSON.stringify(trip)); } catch {}
    }
  }
  paintTrip();
}

function paintTrip() {
  const on = alarm();
  hide("bt-trip", !(trip && trip.level !== "none"));
  if (trip && trip.level === "alarm") {
    $("bt-trip-text").textContent = trip.canaryMoved && trip.canaryMoved.length
      ? "Quantum alarm. A tripwire coin that nobody holds a key for has moved, so a quantum computer is spending Bitcoin. Public sending is switched off; this wallet now sends privately only. Move any exposed coins now."
      : `Quantum alarm. ${trip.earlyMoved.length} of Satoshi's untouched 2009 coins have moved. That may be a quantum computer. Public sending is switched off; this wallet now sends privately only.`;
  } else if (trip && trip.level === "watch") {
    $("bt-trip-text").textContent = `One of Satoshi's untouched 2009 coins (block ${trip.earlyMoved[0]}) has moved. Its owner may have moved it, or a quantum computer. OPEQ keeps watching.`;
  }
  if (NET.mainnet) { $("bt-private").checked = $("bt-private").checked || on; $("bt-private").disabled = on; }
  $("bt-trip-ok").textContent = trip ? (trip.level === "none" ? `Quantum tripwire: quiet. ${NET.mainnet ? `OPEQ's tripwire coins and ${TW.EARLY.length} of Satoshi's coins` : "OPEQ's tripwire coins"} have not moved (checked ${new Date(trip.at).toLocaleString()}).` : "") : "";
}

export function close() {
  if (wallet) wallet.wipe();
  wallet = null; vault = null;
  if ($("bt-bal")) { $("bt-bal").textContent = "…"; $("bt-addr").textContent = ""; hide("bt-main", true); hide("bt-exp", true); hide("bt-pend", true); }
}

export async function open() {
  const s = ui.session();
  if (!s) return;
  if (wallet && vault === s.id) return refresh();
  if (loading) return loading;
  loading = (async () => {
    hide("bt-load", false);
    $("bt-load-text").textContent = "Deriving your Bitcoin keys from your words…";
    try {
      const w = await BtcWallet.fromMaster(s.master, NETNAME);
      const id = s.id;
      w.setPending(loadPending(id));
      w.onPending = (list) => savePending(id, list);
      wallet = w; vault = id;
    } finally { hide("bt-load", true); }
    await refresh();
  })();
  try { await loading; } finally { loading = null; }
}

function paintPending() {
  const list = wallet ? wallet.pending : [];
  hide("bt-pend", !list.length);
  if (list.length) $("bt-pend-text").textContent = list.length === 1 ? "One spend is waiting for a block. Its coins stay reserved until it is mined." : `${list.length} spends are waiting for a block. Their coins stay reserved until they are mined.`;
}

async function refresh() {
  if (!wallet) return;
  $("bt-state").textContent = "checking";
  hide("bt-load", false);
  try { await wallet.scan((n) => { $("bt-load-text").textContent = `Checking your Bitcoin addresses… ${n}`; }); }
  finally { hide("bt-load", true); }
  $("bt-bal").textContent = fmt(wallet.balance());
  const recv = wallet.receiveAddress();
  $("bt-addr").textContent = recv;
  $("bt-explorer").href = `${EXPLORER}/address/${recv}`;
  const risky = wallet.exposed();
  $("bt-exp-text").textContent = risky.length
    ? `${fmt(risky.reduce((n, r) => n + r.balance, 0n))} BTC sits on ${risky.length === 1 ? "an address whose key is" : `${risky.length} addresses whose keys are`} already public, because coins were sent there after it spent. A quantum computer could take it. Move it to a fresh address now.`
    : "";
  hide("bt-exp", !risky.length);
  $("bt-state").textContent = risky.length ? "exposed" : "safe";
  hide("bt-main", false);
  paintPending();
  await tripwire(false);
}

async function fresh() {
  if (!wallet) await open();
  if (!wallet) throw new Error("unlock the wallet first");
  if (!wallet.scannedAt || Date.now() - wallet.scannedAt > 30000) await refresh();
}

const tag = () => ({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds" });

async function deliver(plan, hidden, label) {
  const tx = wallet.sign(plan);
  try { return await wallet.broadcast(tx, { private: hidden }); }
  catch (e) {
    if (!hidden) { if (/refused/.test(e.message)) wallet.forget(tx.txid); throw e; }
    if (alarm()) throw new Error(`private sending did not go through (${e.message}). The quantum alarm is on, so this wallet will not send publicly. Try again later; the signed transaction stays reserved`);
    const pub = await ui.ask({ ...tag(), title: "Private sending did not go through", rows: [["Reason", e.message]],
      notes: [{ text: "You can send the same signed transaction to the public network instead. Your public key will then be visible while it waits for a block, usually a few minutes.", warn: true }] }, "Send publicly");
    if (!pub) { ui.log(`bitcoin ${label}: private sending failed, nothing sent publicly: ${tx.txid}`, "err"); throw new Error("not sent. The signed transaction stays reserved until you check its status"); }
    try { return await wallet.broadcast(tx, { private: false }); }
    catch (x) { if (/refused/.test(x.message)) wallet.forget(tx.txid); throw x; }
  }
}

function shown(tx) {
  $("bt-last-text").textContent = tx.private ? "Sent privately to a miner. It stays hidden until that miner finds a block, which can take a few hours." : "Sent to the network.";
  $("bt-last-link").href = `${EXPLORER}/tx/${tx.txid}`;
  hide("bt-last", false);
}

function feeNote(plan) {
  return plan.fee * 20n > plan.send ? [{ text: `The network fee is more than 5% of the amount (${fmt(plan.fee)} BTC). Consider sending more at once, or waiting for lower fees.`, warn: true }] : [];
}

async function sendFlow() {
  const to = $("bt-to").value.trim();
  const all = $("bt-max").checked;
  const amount = all ? 0n : parseBtc($("bt-amt").value);
  await fresh();
  const hidden = NET.mainnet && ($("bt-private").checked || alarm());
  const rate = await wallet.api.feeRate();
  const plan = await wallet.plan(to, amount, rate, all);
  const rows = [["To", to, true], ["Amount", `${fmt(plan.send)} BTC`], ["Network fee", `${fmt(plan.fee)} BTC (${rate} sat/vB)`]];
  if (plan.change) rows.push(["Change to a fresh address", plan.change, true]);
  const notes = [
    { text: `This empties ${plan.touched.length === 1 ? "one address" : `${plan.touched.length} addresses`} completely, so no coin is left behind a key that this spend makes public.` },
    hidden ? { text: "Sent privately to the MARA mining pool, not to the public network. Nobody sees your public key until the block is mined. It can take a few hours." } : { text: "Sent to the public network. Your public key is visible while the transaction waits for a block." },
    ...feeNote(plan),
  ];
  if (!(await ui.ask({ ...tag(), title: `Send ${fmt(plan.send)} BTC`, rows, notes }, "Send"))) return;
  const tx = await deliver(plan, hidden, "send");
  ui.log(`bitcoin ${tx.private ? "private " : ""}send ${fmt(plan.send)} BTC to ${to}: ${tx.txid}`, "ok");
  $("bt-ok").textContent = tx.private ? "sent privately to a miner" : "sent";
  $("bt-amt").value = ""; $("bt-to").value = ""; $("bt-max").checked = false; $("bt-amt").disabled = false;
  shown(tx);
  await refresh();
}

async function secureFlow() {
  await fresh();
  const rate = await wallet.api.feeRate();
  const plan = await wallet.securePlan(rate);
  const hidden = NET.mainnet;
  if (!(await ui.ask({ ...tag(), title: "Move exposed bitcoin to a fresh address",
    rows: [["Amount", `${fmt(plan.send)} BTC`], ["To your fresh address", plan.to, true], ["Network fee", `${fmt(plan.fee)} BTC (${rate} sat/vB)`]],
    notes: [{ text: hidden ? "Sent privately to a miner so the exposed key is not raced in the public network." : "On the test network this goes to the public network." }, ...feeNote(plan)] }, "Move"))) return;
  const tx = await deliver(plan, hidden, "move");
  ui.log(`bitcoin moved ${fmt(plan.send)} BTC off exposed addresses: ${tx.txid}`, "ok");
  $("bt-ok").textContent = "moved to a fresh address";
  shown(tx);
  await refresh();
}

async function checkPending() {
  if (!wallet || !wallet.pending.length) return;
  const lines = [];
  for (const p of wallet.pending.slice()) {
    let st = await wallet.api.status(p.txid).catch(() => ({ known: false }));
    if (!st.known && NET.mainnet) st = await new Slipstream().status(p.txid).catch(() => ({ known: false }));
    if (st.known) { lines.push(st.confirmed ? `${p.txid.slice(0, 10)}… is mined` : `${p.txid.slice(0, 10)}… is waiting${st.nextBlock ? " in the miner's next block" : ""}`); continue; }
    if (Date.now() - Number(p.at || 0) > FORGET_AFTER) { wallet.forget(p.txid); lines.push(`${p.txid.slice(0, 10)}… was never seen by the network or the miner and is released`); }
    else lines.push(`${p.txid.slice(0, 10)}… is not seen yet; its coins are released after three days if it never appears`);
  }
  $("bt-ok").textContent = lines.join(". ");
  await refresh();
}

export function init(u) {
  ui = u;
  if (!$("btc-view")) return;
  $("bt-to").placeholder = `${NETWORKS[NETNAME].hrp}1…`;
  hide("bt-private-row", !NET.mainnet);
  $("bt-copy").addEventListener("click", (e) => ui.copyTo(e.currentTarget, $("bt-addr").textContent, "Bitcoin address copied"));
  $("bt-refresh").addEventListener("click", () => ui.guard("bt-err", null, refresh));
  $("bt-send-go").addEventListener("click", () => ui.guard("bt-err", "bt-ok", sendFlow));
  $("bt-exp-go").addEventListener("click", () => ui.guard("bt-err", "bt-ok", secureFlow));
  $("bt-pend-check").addEventListener("click", () => ui.guard("bt-err", "bt-ok", checkPending));
  $("bt-track").addEventListener("click", () => ui.guard("bt-err", "bt-ok", checkPending));
  $("bt-max").addEventListener("change", () => { $("bt-amt").disabled = $("bt-max").checked; });
}
