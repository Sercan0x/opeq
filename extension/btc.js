import { BtcWallet, Slipstream, Network, NETWORKS } from "./lib/bitcoin.js";
import * as TW from "./lib/tripwire.js";
import * as SEAL from "./lib/seal.js";
import { NET } from "./net.js";
import * as QVU from "./qvaultui.js";

const $ = (id) => document.getElementById(id);
const NETNAME = NET.mainnet ? "main" : "signet";
const EXPLORER = NET.mainnet ? "https://mempool.space" : "https://mempool.space/signet";
const FORGET_AFTER = 3 * 86400000;
const TRIP_KEY = `opeq:btc-tripwire:${NETNAME}`;
const SEAL_WAIT = 3600000;
const SEAL_BATCH = 6;
const CONFIRM_BATCH = 6;
let sealErr = "", chainApi = null;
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

const readJson = (k, fallback) => { try { const v = JSON.parse(localStorage.getItem(k) || "null"); return v === null ? fallback : v; } catch { return fallback; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
function storeFor(id) {
  const pk = `opeq:btc-pending:${NETNAME}:${id}`, rk = `opeq:btc-revealed:${NETNAME}:${id}`, sk = `opeq:btc-seals:${NETNAME}:${id}`;
  return {
    keys: [pk, rk],
    sealKey: sk,
    loadSeals: () => SEAL.cleanSeals(readJson(sk, {})),
    saveSeal: (a, rec) => {
      const all = SEAL.cleanSeals(readJson(sk, {}));
      const cur = all[a];
      if (cur && cur.c === rec.c && cur.height !== null && rec.height === null) return;
      all[a] = rec;
      writeJson(sk, all);
    },
    loadPending: () => readJson(pk, []),
    savePending: (l) => writeJson(pk, l),
    loadRevealed: () => readJson(rk, []),
    saveRevealed: (l) => writeJson(rk, [...new Set([...readJson(rk, []), ...l])]),
  };
}

function loadTrip() { const v = readJson(TRIP_KEY, null); return v && typeof v.at === "number" && typeof v.level === "string" ? v : null; }
export const alarm = () => { const t = loadTrip(); return !!(t && t.level === "alarm"); };
let tripErrors = 0;

function saveTrip(next) {
  const cur = loadTrip();
  if (cur && cur.level === "alarm" && next.level !== "alarm" && !next.cleared) next = { ...cur, at: next.at };
  const { cleared, ...rest } = next;
  writeJson(TRIP_KEY, rest);
}

async function tripwire(force) {
  const cur = loadTrip();
  if (force || !cur || Date.now() - cur.at > TW.CHECK_EVERY) {
    const fresh = await TW.check(wallet.api, NETNAME).catch(() => null);
    tripErrors = fresh ? fresh.errors : 1;
    if (fresh && (fresh.level !== "none" || fresh.errors === 0)) saveTrip(fresh);
  }
  paintTrip();
}

async function recheck() {
  const strict = await TW.check(wallet.api, NETNAME, true);
  if (strict.errors) throw new Error("could not reach both coin servers to confirm; the alarm stays on. Try again later");
  const loose = await TW.check(wallet.api, NETNAME, false);
  if (strict.level === "none" && loose.level === "none" && !loose.errors) { saveTrip({ ...strict, cleared: true }); $("bt-ok").textContent = "both coin servers agree that nothing has moved; the alarm is cleared"; }
  else if (strict.level === "none") $("bt-ok").textContent = loose.errors ? "a coin server stopped answering during the check; the alarm stays on. Try again later" : "the coin servers disagree about whether a watched coin moved; the alarm stays on";
  else { saveTrip(strict); $("bt-ok").textContent = "both coin servers confirm the move; the alarm stays on"; }
  paintTrip();
}

function paintTrip() {
  const trip = loadTrip(), on = !!(trip && trip.level === "alarm");
  hide("bt-trip", !(trip && trip.level !== "none"));
  hide("bt-trip-go", !on);
  if (on) {
    $("bt-trip-text").textContent = trip.canaryMoved && trip.canaryMoved.length
      ? "Quantum alarm. A tripwire coin that nobody holds a key for has moved, so a quantum computer is likely spending Bitcoin. Public sending is switched off; this wallet now sends privately only. Move any exposed coins now, and save your recovery kit."
      : `Quantum alarm. ${trip.earlyMoved.length} of Satoshi's untouched 2009 coins have moved. That may be a quantum computer. Public sending is switched off; this wallet now sends privately only. Save your recovery kit.`;
  } else if (trip && trip.level === "watch") {
    $("bt-trip-text").textContent = `One of Satoshi's untouched 2009 coins (block ${trip.earlyMoved[0]}) has moved. Its owner may have moved it, or a quantum computer. OPEQ keeps watching.`;
  }
  if (NET.mainnet) { $("bt-private").checked = $("bt-private").checked || on; $("bt-private").disabled = on; }
  const watched = NET.mainnet ? `OPEQ's tripwire coins and ${TW.EARLY.length} of Satoshi's coins` : "OPEQ's tripwire coins";
  $("bt-trip-ok").textContent = !trip ? (tripErrors ? "Quantum tripwire: could not check yet; it tries again when you refresh." : "")
    : trip.level === "none" ? `Quantum tripwire: quiet. ${watched} have not moved (checked ${new Date(trip.at).toLocaleString()}).` : "";
}

const lastKey = (id) => `opeq:btc-last:${NETNAME}:${id}`;
export function lastScan(id) {
  const v = readJson(lastKey(id), null);
  if (!v || typeof v.sats !== "string" || !/^\d{1,16}$/.test(v.sats) || !Number.isFinite(v.at)) return null;
  return { sats: BigInt(v.sats), at: v.at };
}

export function forgetLast(id) { try { localStorage.removeItem(lastKey(id)); } catch {} }

export function close() {
  sealErr = "";
  if (wallet) wallet.wipe();
  wallet = null; vault = null;
  if ($("bt-bal")) { $("bt-bal").textContent = "…"; $("bt-addr").textContent = ""; for (const id of ["bt-main", "bt-exp", "bt-pend", "bt-note", "bt-seal-text", "bt-seal-kit"]) hide(id, true); }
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
      if (!ui.session() || ui.session().id !== s.id) { w.wipe(); return; }
      w.store = storeFor(s.id);
      w.sync();
      w.reserved = QVU.reserved();
      w.hold(QVU.held());
      wallet = w; vault = s.id;
      QVU.paint();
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

function paintNote() {
  const parts = [];
  const inc = wallet.incoming();
  if (inc > 0n) parts.push(`${fmt(inc)} BTC is on its way and can be spent once it has a confirmation.`);
  const doubt = wallet.doubtful();
  if (doubt.length) parts.push(`The two coin servers disagree about ${doubt.length === 1 ? "one address" : `${doubt.length} addresses`} right now. Its coins are counted but not spent until they agree.`);
  $("bt-note").textContent = parts.join(" ");
  hide("bt-note", !parts.length);
}

function paintSeals() {
  if (!wallet || !wallet.store || !wallet.view) return;
  const all = wallet.store.loadSeals();
  const held = wallet.view.filter((r) => r.balance > 0n || r.incoming > 0n);
  const sealed = Object.keys(all).length;
  const anchored = Object.values(all).filter((r) => r.height !== null);
  const open = held.filter((r) => !all[r.address]).length;
  const last = anchored.reduce((m, r) => Math.max(m, r.height), 0);
  let text = "";
  if (sealed) {
    text = `Ownership seals: ${sealed === 1 ? "1 address" : `${sealed} addresses`} sealed, ${anchored.length} written into Bitcoin${last ? ` (latest in block ${last.toLocaleString("en-US")})` : ""}.`;
    if (anchored.length < sealed) text += " A seal is written into a block within a few hours.";
    if (open) text += ` ${open === 1 ? "One funded address waits" : `${open} funded addresses wait`} for a seal.`;
    text += " If Bitcoin ever freezes old coins against quantum theft, these show the coins were yours before it began. Seals do not protect coins on their own.";
  }
  if (sealErr) text += `${text ? " " : ""}Ownership seals: ${sealErr}`;
  $("bt-seal-text").textContent = text;
  hide("bt-seal-text", !text);
  hide("bt-seal-kit", !sealed);
}

async function seals() {
  const w = wallet;
  if (!w || !w.store || !w.view || w.sealing) return;
  w.sealing = true;
  let err = "";
  try {
    const all = w.store.loadSeals();
    const recv = w.receiveAddress();
    const change = new Set(w.pending.map((p) => p.change).filter(Boolean));
    const want = w.view.filter((r) => !all[r.address] && (r.balance > 0n || r.incoming > 0n || r.address === recv || change.has(r.address))).slice(0, SEAL_BATCH);
    for (const r of want) {
      if (wallet !== w) return;
      try {
        const k = await w.key(r.branch, r.index);
        const s = await SEAL.seal(k.key, NETNAME);
        if (s.address !== r.address) throw new Error("a seal named the wrong address");
        if (wallet !== w) return;
        w.store.saveSeal(s.address, s.record);
      } catch (e) {
        err = /calendar/.test(e.message) ? "could not reach a timestamp calendar; it tries again on the next refresh." : `${e.message}.`;
        break;
      }
    }
    if (!chainApi) chainApi = new Network(NETWORKS.main.api);
    const roots = new Map();
    const blockRoot = (h) => { if (!roots.has(h)) roots.set(h, chainApi.blockRoot(h)); return roots.get(h); };
    const now = Date.now();
    const due = Object.entries(w.store.loadSeals())
      .filter(([, rec]) => rec.height === null && now - rec.at >= SEAL_WAIT && now - rec.tried >= SEAL_WAIT)
      .sort((a, b) => a[1].tried - b[1].tried)
      .slice(0, CONFIRM_BATCH);
    for (const [a, rec] of due) {
      if (wallet !== w) return;
      let next;
      try { next = await SEAL.confirm(rec, blockRoot); } catch { next = { ...rec, tried: Date.now() }; }
      if (wallet !== w) return;
      w.store.saveSeal(a, next);
    }
  } finally {
    w.sealing = false;
    if (wallet === w) { sealErr = err; paintSeals(); }
  }
}

async function saveKit() {
  await fresh();
  const w = wallet;
  const all = w.store.loadSeals();
  const rows = w.view.filter((r) => all[r.address]);
  if (!rows.length) throw new Error("no seals yet");
  const full = alarm();
  if (!(await ui.ask({ ...tag(), title: "Save your recovery kit", rows: [["Seals", String(rows.length)], ["Written into Bitcoin", String(rows.filter((r) => all[r.address].height !== null).length)]],
    notes: full
      ? [{ text: "The quantum alarm is on, so this kit includes the signed proofs. They show your public keys. Keep the file offline and private, like your words.", warn: true }]
      : [{ text: "The kit holds each seal's timestamp proof. The signed proofs are left out so no public key is written to a file; this wallet rebuilds them from your words whenever they are needed." },
         { text: "Keep the file with your backup. A seal made on this device exists only here and in this file." }] }, "Save"))) return;
  if (wallet !== w) throw new Error("the wallet changed; open it again and save the kit");
  const entries = [], skipped = [];
  for (const r of rows) {
    try {
      const k = await w.key(r.branch, r.index);
      entries.push(SEAL.kitEntry(k.key, NETNAME, all[r.address], full));
    } catch { skipped.push(r.address); }
  }
  if (!entries.length) throw new Error("no seal could be written to the kit");
  const kit = {
    format: "OPEQ Bitcoin recovery kit v1",
    scheme: "PACT/v1 (Paradigm, May 2026): commitment = SHA256(\"PACT/v1 commitment\" || salt || SHA256(BIP-322 full signature)), timestamped with OpenTimestamps",
    network: SEAL.NETWORK_NAMES[NETNAME],
    salt_rule: "salt = SHA256(\"OPEQ PACT salt v1\" || private key || scriptPubKey); the BIP-322 signature uses plain RFC 6979 nonces with no extra entropy and no low-R grinding, so both rebuild from the 24 words",
    created: new Date().toISOString(),
    seals: entries,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(kit, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `opeq-bitcoin-recovery-kit-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  $("bt-ok").textContent = skipped.length ? `recovery kit saved; ${skipped.length} damaged seal${skipped.length === 1 ? " was" : "s were"} left out and will be made again` : "recovery kit saved";
}

async function refresh() {
  const w = wallet;
  if (!w) return;
  if (w.refreshing) return w.refreshing;
  w.refreshing = scanAndPaint();
  try { return await w.refreshing; } finally { w.refreshing = null; }
}

async function scanAndPaint() {
  if (!wallet) return;
  const w = wallet;
  $("bt-state").textContent = "checking";
  hide("bt-load", false);
  $("bt-load-text").textContent = "Checking your Bitcoin addresses…";
  try { await w.scan((n) => { if (wallet === w) $("bt-load-text").textContent = `Checking your Bitcoin addresses… ${n}`; }); }
  finally { if (wallet === w) hide("bt-load", true); }
  if (wallet !== w) return;
  $("bt-bal").textContent = fmt(wallet.balance());
  if (vault) {
    const last = { sats: wallet.balance(), at: Date.now() };
    writeJson(lastKey(vault), { sats: String(last.sats), at: last.at });
    document.dispatchEvent(new CustomEvent("opeq:holdings", { detail: { vault, net: "btc", last } }));
  }
  const recv = wallet.receiveAddress();
  $("bt-addr").textContent = recv;
  $("bt-explorer").href = `${EXPLORER}/address/${recv}`;
  const risky = wallet.exposed();
  $("bt-exp-text").textContent = risky.length
    ? `${fmt(risky.reduce((n, r) => n + r.balance, 0n))} BTC sits on ${risky.length === 1 ? "an address whose key is" : `${risky.length} addresses whose keys are`} already public. A quantum computer could take it. Move it to a fresh address now.`
    : "";
  hide("bt-exp", !risky.length);
  $("bt-state").textContent = risky.length ? "exposed" : "safe";
  hide("bt-main", false);
  paintPending();
  paintNote();
  await tripwire(false);
  paintSeals();
  seals();
  QVU.paint();
}

async function fresh() {
  if (!wallet) await open();
  if (!wallet) throw new Error("unlock the wallet first");
  if (!wallet.scannedAt || Date.now() - wallet.scannedAt > 30000) await refresh();
  else wallet.sync();
}

const tag = () => ({ tag: NET.mainnet ? "Bitcoin mainnet, real funds" : "Bitcoin signet, test funds" });

async function deliver(plan, hidden, label) {
  const tx = wallet.sign(plan);
  if (!hidden) {
    try { return await wallet.broadcast(tx, { private: false }); }
    catch (e) { if (e.refused) wallet.forget(tx.txid); throw e; }
  }
  try { return await wallet.broadcast(tx, { private: true }); }
  catch (e) {
    const mayHave = !e.refused;
    if (mayHave) {
      const st = await new Slipstream().status(tx.txid).catch(() => null);
      if (st && st.known) return { ...tx, private: true };
    }
    if (alarm()) throw new Error(`private sending did not go through (${e.message}). The quantum alarm is on, so this wallet will not send publicly. The signed transaction stays reserved; check its status later`);
    const pub = await ui.ask({ ...tag(), title: mayHave ? "The miner did not confirm it received the transaction" : "The miner refused the transaction", rows: [["Reason", e.message]],
      notes: [{ text: mayHave
        ? "It may still have reached the miner. You can send the same signed transaction to the public network too; it cannot be paid twice. Your public key will then be visible while it waits for a block."
        : "You can send the same signed transaction to the public network instead. Your public key will then be visible while it waits for a block, usually a few minutes.", warn: true }] }, "Send publicly");
    if (!pub) {
      if (!mayHave) wallet.forget(tx.txid);
      ui.log(`bitcoin ${label}: not sent publicly: ${tx.txid}`, "err");
      throw new Error(mayHave ? "not sent publicly. It may still be with the miner, so its coins stay reserved; check its status later" : "not sent; nothing left this wallet");
    }
    try { return await wallet.broadcast(tx, { private: false }); }
    catch (x) { if (x.refused && !mayHave) wallet.forget(tx.txid); throw x; }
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
  if (!wallet) return;
  wallet.sync();
  if (!wallet.pending.length) return;
  const lines = [];
  for (const p of wallet.pending.slice()) {
    const id = `${p.txid.slice(0, 10)}…`;
    const pub = await wallet.api.status(p.txid).catch(() => ({ known: false, definite: false }));
    if (pub.known) { lines.push(pub.confirmed ? `${id} is mined` : `${id} is in the public mempool`); continue; }
    let miner = { known: false, definite: !p.sentPrivately };
    if (p.sentPrivately && NET.mainnet) miner = await new Slipstream().status(p.txid).catch(() => ({ known: false, definite: false }));
    if (miner.known) { lines.push(miner.confirmed ? `${id} is mined` : `${id} is waiting at the miner${miner.nextBlock ? ", in its next block" : ""}`); continue; }
    if (pub.definite && miner.definite && Date.now() - p.at > FORGET_AFTER) { wallet.forget(p.txid); lines.push(`${id} was never seen by the network or the miner and its coins are released`); }
    else lines.push(`${id} is not confirmed as unknown yet; its coins stay reserved`);
  }
  $("bt-ok").textContent = lines.join(". ");
  await refresh();
}

export function background(fn) {
  const e = $("bt-err");
  if (e) e.textContent = "";
  return fn().catch((err) => { const x = $("bt-err"); if (x && wallet) x.textContent = err && err.message ? err.message : String(err); });
}

export function init(u) {
  ui = u;
  if (!$("btc-view")) return;
  $("bt-to").placeholder = `${NETWORKS[NETNAME].hrp}1…`;
  hide("bt-private-row", !NET.mainnet);
  $("bt-copy").addEventListener("click", (e) => ui.copyTo(e.currentTarget, $("bt-addr").textContent, "Bitcoin address copied"));
  $("bt-refresh").addEventListener("click", () => background(refresh));
  $("bt-send-go").addEventListener("click", () => ui.guard("bt-err", "bt-ok", sendFlow));
  $("bt-exp-go").addEventListener("click", () => ui.guard("bt-err", "bt-ok", secureFlow));
  $("bt-pend-check").addEventListener("click", () => ui.guard("bt-err", "bt-ok", checkPending));
  $("bt-trip-go").addEventListener("click", () => ui.guard("bt-err", "bt-ok", recheck));
  $("bt-seal-kit").addEventListener("click", () => ui.guard("bt-err", "bt-ok", saveKit));
  $("bt-max").addEventListener("change", () => { $("bt-amt").disabled = $("bt-max").checked; });
  QVU.init(u, { fmt, parseBtc, alarm, current: () => wallet, ready: async () => { await fresh(); wallet.reserved = QVU.reserved(); return wallet; }, refresh });
  window.addEventListener("storage", (e) => {
    if (e.key === TRIP_KEY) paintTrip();
    if (wallet && wallet.store && e.key === wallet.store.sealKey) paintSeals();
    if (wallet && wallet.store && wallet.store.keys.includes(e.key)) { wallet.sync(); wallet.scannedAt = 0; paintPending(); }
  });
}
