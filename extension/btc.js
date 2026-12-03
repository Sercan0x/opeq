import { BtcWallet, Slipstream, NETWORKS } from "./lib/bitcoin.js";
import { NET } from "./net.js";

const $ = (id) => document.getElementById(id);
const NETNAME = NET.mainnet ? "main" : "signet";
const EXPLORER = NET.mainnet ? "https://mempool.space" : "https://mempool.space/signet";
let ui = null, wallet = null, vault = null, loading = null, last = null;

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

export function close() {
  wallet = null; vault = null; last = null;
  if ($("b-bal")) { $("b-bal").textContent = "…"; $("b-addr").textContent = ""; hide("b-main", true); hide("b-exp", true); }
}

export async function open() {
  const s = ui.session();
  if (!s) return;
  if (wallet && vault === s.id) return refresh();
  if (loading) return loading;
  loading = (async () => {
    hide("b-load", false);
    $("b-load-text").textContent = "Deriving your Bitcoin keys from your words…";
    try {
      wallet = await BtcWallet.fromMaster(s.master, NETNAME);
      vault = s.id;
    } finally { hide("b-load", true); }
    await refresh();
  })();
  try { await loading; } finally { loading = null; }
}

async function refresh() {
  if (!wallet) return;
  $("b-state").textContent = "checking";
  hide("b-load", false);
  try { await wallet.scan((n) => { $("b-load-text").textContent = `Checking your Bitcoin addresses… ${n}`; }); }
  finally { hide("b-load", true); }
  $("b-bal").textContent = fmt(wallet.balance());
  const recv = wallet.receiveAddress();
  $("b-addr").textContent = recv;
  $("b-explorer").href = `${EXPLORER}/address/${recv}`;
  const risky = wallet.exposed();
  $("b-exp-text").textContent = risky.length
    ? `${fmt(risky.reduce((n, r) => n + r.balance, 0n))} BTC sits on ${risky.length === 1 ? "an address whose key is" : `${risky.length} addresses whose keys are`} already public, because coins were sent there after it spent. A quantum computer could take it. Move it to a fresh address now.`
    : "";
  hide("b-exp", !risky.length);
  $("b-state").textContent = risky.length ? "exposed" : "safe";
  hide("b-main", false);
}

async function feeRate() {
  const r = await wallet.api.feeRate();
  return Math.max(1, Math.ceil(r));
}

function shown(tx, hidden) {
  last = { txid: tx.txid, hidden };
  $("b-last-text").textContent = hidden ? "Sent privately to a miner. It stays hidden until that miner finds a block, which can take a few hours." : "Sent to the network.";
  $("b-last-link").href = `${EXPLORER}/tx/${tx.txid}`;
  hide("b-last", false);
  hide("b-track", !hidden);
}

async function sendFlow() {
  const to = $("b-to").value.trim();
  const all = $("b-max").checked;
  const amount = all ? 0n : parseBtc($("b-amt").value);
  const hidden = NET.mainnet && $("b-private").checked;
  const rate = await feeRate();
  if (!wallet.scannedAt || Date.now() - wallet.scannedAt > 30000) await wallet.scan();
  const plan = await wallet.plan(to, amount, rate, all);
  const rows = [["To", to, true], ["Amount", `${fmt(plan.send)} BTC`], ["Network fee", `${fmt(plan.fee)} BTC (${rate} sat/vB)`]];
  if (plan.change) rows.push(["Change to a fresh address", plan.change, true]);
  const notes = [
    { text: `This empties ${plan.touched.length === 1 ? "one address" : `${plan.touched.length} addresses`} completely, so no coin is left behind a key that this spend makes public.` },
    hidden ? { text: "Sent privately to the MARA mining pool, not to the public network. Nobody sees your public key until the block is mined. It can take a few hours." } : { text: "Sent to the public network. Your public key is visible while the transaction waits for a block." },
  ];
  if (!(await ui.ask({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds", title: `Send ${fmt(plan.send)} BTC`, rows, notes }, "Send"))) return;
  const tx = await wallet.send(plan, { private: hidden });
  ui.log(`bitcoin ${hidden ? "private " : ""}send ${fmt(plan.send)} BTC to ${to}: ${tx.txid}`, "ok");
  $("b-ok").textContent = hidden ? "sent privately to a miner" : "sent";
  $("b-amt").value = ""; $("b-to").value = ""; $("b-max").checked = false;
  shown(tx, hidden);
  await refresh();
}

async function secureFlow() {
  const rate = await feeRate();
  if (!wallet.scannedAt || Date.now() - wallet.scannedAt > 30000) await wallet.scan();
  const plan = await wallet.securePlan(rate);
  const hidden = NET.mainnet;
  if (!(await ui.ask({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds", title: "Move exposed bitcoin to a fresh address",
    rows: [["Amount", `${fmt(plan.send)} BTC`], ["To your fresh address", plan.to, true], ["Network fee", `${fmt(plan.fee)} BTC (${rate} sat/vB)`]],
    notes: [{ text: hidden ? "Sent privately to a miner so the exposed key is not raced in the public network." : "On the test network this goes to the public network." }] }, "Move"))) return;
  const tx = await wallet.send(plan, { private: hidden });
  ui.log(`bitcoin moved ${fmt(plan.send)} BTC off exposed addresses: ${tx.txid}`, "ok");
  $("b-ok").textContent = "moved to a fresh address";
  shown(tx, hidden);
  await refresh();
}

async function track() {
  if (!last || !last.hidden) return;
  const st = await new Slipstream().status(last.txid);
  $("b-ok").textContent = !st.known ? "the miner does not report this transaction yet" : st.confirmed ? `mined in block ${st.height}` : st.nextBlock ? "waiting, in the miner's next block template" : "waiting for the miner to find a block";
}

export function init(u) {
  ui = u;
  if (!$("btc-view")) return;
  $("b-to").placeholder = `${NETWORKS[NETNAME].hrp}1…`;
  hide("b-private-row", !NET.mainnet);
  $("b-copy").addEventListener("click", (e) => ui.copyTo(e.currentTarget, $("b-addr").textContent, "Bitcoin address copied"));
  $("b-refresh").addEventListener("click", () => ui.guard("b-err", null, refresh));
  $("b-send-go").addEventListener("click", () => ui.guard("b-err", "b-ok", sendFlow));
  $("b-exp-go").addEventListener("click", () => ui.guard("b-err", "b-ok", secureFlow));
  $("b-track").addEventListener("click", () => ui.guard("b-err", null, track));
  $("b-max").addEventListener("change", () => { $("b-amt").disabled = $("b-max").checked; });
}
