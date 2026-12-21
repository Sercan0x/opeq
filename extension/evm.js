import { EvmChain, EvmRpc, checkAddress, parseUnits, formatUnits, REKEY_SOON, EXEC_GAS, REKEY_GAS, SETUP_GAS } from "./lib/evmwallet.js";
import { encodeErc20Transfer, factoryAddress } from "./lib/evmwots.js";
import { IdbStore } from "./lib/vaultstore.js";
import { NET } from "./net.js";
import { sha256 } from "./lib/sha256.js";
import * as MSV from "./evmvault.js";
import * as SF from "./safeui.js";
import * as BR from "./bridge.js";
import * as SW from "./evmswap.js";
import * as NF from "./lib/nfts.js";
import { nftView } from "./nftui.js";
import { UNI } from "./lib/uniswap.js";
import * as HS from "./lib/hoodstocks.js";
import { balRow, held, repaint } from "./balrow.js";
import { b58encode } from "./lib/solana.js";
import { factoryAddress as msFactoryAddress } from "./lib/evmmultisig.js";
import { approveCall, readAllowance } from "./lib/agentevm.js";
import * as BTC from "./btc.js";
import { ASSETS as RELAY_ASSETS } from "./lib/relay.js";
import { NATIVE_COIN, DOLLAR_NATIVE } from "./lib/portfolio.js";
import * as PFU from "./portfolio.js";

const $ = (id) => document.getElementById(id);
const store = new IdbStore("opeq-evm");
const NETS = NET.evm || [];
const TOK_MAX = 20;
let ui = null;
let chain = null;
let status = null;
let tokens = [];
let loading = null;

export function available() {
  return NETS.length > 0 && !!$("evm-view");
}

function hide(id, on) { $(id).classList.toggle("hidden", on); }

function bar(id, frac) {
  const el = $(id);
  if (frac === null) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.firstElementChild.style.width = `${Math.round(frac * 100)}%`;
}

const CHAIN_KEY = "opeq:chain";
const COLORS = { 1: "#627eea", 8453: "#0052ff", 84532: "#0052ff", 42161: "#28a0f0", 421614: "#28a0f0", 4663: "#ccff00", 57073: "#7132f5", 56: "#f0b90b", 99901: "#97fce4", 5042: "#1f3b66", 11155111: "#627eea" };
let picked = "sol";
function net() { return NETS.find((n) => String(n.chainId) === picked) || NETS[0]; }
const evmOn = () => picked !== "sol" && picked !== "btc";
const btcOn = () => picked === "btc";
const CHOICES = () => [{ v: "sol", name: "Solana", tag: NET.mainnet ? "" : "devnet", sol: true }, ...($("btc-view") ? [{ v: "btc", name: "Bitcoin", tag: NET.mainnet ? "" : "signet", color: "#f7931a" }] : []), ...NETS.map((n) => ({ v: String(n.chainId), name: n.name.replace(/ Sepolia$/, "").replace(/ Chain$/, ""), tag: /sepolia|test/i.test(n.name) ? "testnet" : "", color: COLORS[n.chainId] || "#8a96a8" }))];

const LOGOS = { btc: "btc", 1: "eth", 11155111: "eth", 8453: "base", 84532: "base", 42161: "arb", 421614: "arb", 4663: "hood", 57073: "ink", 56: "bnb", 99901: "elysium", 5042: "arc" };

function icon(el, c) {
  const logo = c.sol ? "sol" : LOGOS[c.v];
  el.className = "chain-ico" + (logo ? ` logo l-${logo}` : "") + (c.tag ? " test" : "");
  el.style.background = logo ? "" : c.color;
}

function mode() {
  $("v-wallet").classList.toggle("evm-mode", picked !== "sol");
  hide("evm-view", !evmOn());
  if ($("btc-view")) hide("btc-view", !btcOn());
}

function explorer(kind, v) { return `${net().explorer}/${kind}/${v}`; }

function last(text, hash) {
  $("e-last-text").textContent = text;
  $("e-last-link").href = explorer("tx", hash);
  hide("e-last", false);
}

const RECENT_MAX = 30;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const recentKey = () => `opeq:evm-recent:${chain.vaultId}`;

async function recentList() {
  let list = [];
  try { list = (await chrome.storage.local.get(recentKey()))[recentKey()]; } catch {}
  return Array.isArray(list) ? list.filter((a) => typeof a === "string" && /^0x[0-9a-f]{40}$/.test(a)) : [];
}

async function remember(to) {
  const list = [to, ...(await recentList()).filter((a) => a !== to)].slice(0, RECENT_MAX);
  try { await chrome.storage.local.set({ [recentKey()]: list }); } catch {}
}

function similar(a, b) {
  let p = 0, q = 0;
  while (p < a.length && a[p] === b[p]) p++;
  while (q < a.length && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  return p >= 2 && q >= 2 && p + q >= 7;
}

async function lookalike(to) {
  const twin = (await recentList()).find((a) => a !== to && similar(a.slice(2), to.slice(2)));
  if (!twin) return;
  const go = await ui.ask({ ...tag(), title: "This address looks like one you used before", rows: [["New address", to, true], ["You sent to", twin, true]],
    notes: [{ text: "Scammers create addresses that start and end like ones you use, then wait for you to copy theirs from your history. Compare every character.", warn: true }, { text: "Continue only if you just copied this address from the receiver yourself." }] }, "It is the right address");
  if (!go) throw new Error("cancelled: check the address with the receiver");
}

const tokKey = () => `opeq:evm-tokens:${chain.vaultId}:${chain.id}`;

async function loadTokens() {
  let list = [];
  try { list = (await chrome.storage.local.get(tokKey()))[tokKey()]; } catch {}
  return (Array.isArray(list) ? list : []).filter((a) => typeof a === "string" && /^0x[0-9a-f]{40}$/.test(a)).slice(0, TOK_MAX);
}

async function saveTokens(list) {
  try { await chrome.storage.local.set({ [tokKey()]: list.slice(0, TOK_MAX) }); } catch {}
}

let bridgePaint = null;
let swapPaint = null;

export function notReady(a) {
  if (a.ready) return "";
  return `Your OPEQ account on ${a.name} is not set up yet. The funds arrive anyway, but you can only move them after Set up there, and Set up is paid from that network's gas key (${a.feeAddress}), which this bridge does not fund${a.feeBal === 0n ? " and which is empty right now" : ""}. Send a little ${a.symbol || "of its coin"} on ${a.name} to that gas key first.`;
}

export async function accountOn(chainId) {
  const s = ui.session();
  if (!s) throw new Error("unlock the wallet first");
  const n = NETS.find((x) => x.chainId === chainId);
  if (!n) throw new Error("that network is not available in this wallet");
  const c = new EvmChain({ chain: n, store, macKey: await macFor(s.master), legacyMac: s.macKey, vaultId: s.id, master: s.master.slice(), compute: ui.compute });
  try {
    await c.loadIdentity(null);
    const st = await c.status().catch(() => null);
    return { address: c.account, ready: !!st && st.state === "ready", feeAddress: c.feeAddress, feeBal: st ? st.feeBal : null, name: n.name, symbol: n.symbol };
  } finally { c.master.fill(0); c.fee = 0n; }
}

export function chainInfo(v) {
  const c = CHOICES().find((x) => x.v === String(v));
  return c ? { name: c.name, logo: c.sol ? "sol" : LOGOS[c.v] || null, color: c.color || null, test: !!c.tag } : null;
}

const units = (v, d) => Number(v / 10n ** BigInt(d)) + Number(v % 10n ** BigInt(d)) / 10 ** d;
const pad = (a) => "000000000000000000000000" + a.slice(2);
const decMemo = new Map();

async function stablesOn(n) {
  const list = [];
  const add = (a) => { if (a && a !== ZERO_ADDR && !list.includes(a) && !(n.chainId === ARC && a === ARC_USDC)) list.push(a); };
  if (UNI[n.chainId]) add(UNI[n.chainId].stable);
  if (RELAY_ASSETS[n.chainId] && RELAY_ASSETS[n.chainId].usdc) add(RELAY_ASSETS[n.chainId].usdc.address);
  return list;
}

export async function holdingsAll() {
  const s = ui && ui.session();
  if (!s || !NETS.length || !NET.mainnet) return null;
  if (!(await store.get(`${s.id}:evm:id:${factoryAddress()}`))) return null;
  const me = chain && chain.vaultId === s.id && chain.account ? { address: chain.account, feeAddress: chain.feeAddress } : await accountOn(NETS[0].chainId);
  if (ui.session() !== s) return null;
  const saved = async (id) => { const k = `opeq:evm-tokens:${s.id}:${id}`; try { const v = (await chrome.storage.local.get(k))[k]; return Array.isArray(v) ? v.filter((a) => typeof a === "string" && /^0x[0-9a-f]{40}$/.test(a)).slice(0, TOK_MAX) : []; } catch { return []; } };
  const out = [];
  for (const n of NETS) {
    if (ui.session() !== s) return null;
    const rpc = new EvmRpc(n.rpc);
    try {
      const [bal, fee] = await Promise.all([rpc.balance(me.address), rpc.balance(me.feeAddress)]);
      const items = [];
      const native = bal + fee;
      if (native > 0n) items.push(DOLLAR_NATIVE.has(n.chainId) ? { net: n.chainId, usd: units(native, 18), symbol: n.symbol } : { net: n.chainId, amount: units(native, 18), coin: NATIVE_COIN[n.chainId] || null, symbol: n.symbol });
      const stables = await stablesOn(n);
      const others = (await saved(n.chainId)).filter((a) => !stables.includes(a) && !(n.chainId === ARC && a === ARC_USDC));
      for (const a of [...stables, ...others]) {
        try {
          const raw = BigInt(await rpc.ethCall(a, "0x70a08231" + pad(me.address)));
          if (raw === 0n) continue;
          if (!stables.includes(a)) { items.push({ net: n.chainId, usd: null }); continue; }
          const key = `${n.chainId}:${a}`;
          if (!decMemo.has(key)) decMemo.set(key, Number(BigInt(await rpc.ethCall(a, "0x313ce567"))));
          const d = decMemo.get(key);
          items.push(d >= 0 && d <= 36 ? { net: n.chainId, usd: units(raw, d) } : { net: n.chainId, usd: null });
        } catch {
          items.push({ net: n.chainId, usd: null });
        }
      }
      out.push({ net: n.chainId, items });
    } catch {
      out.push({ net: n.chainId, items: [], failed: true });
    }
  }
  return out;
}

function clearCard() {
  if (nftUi) nftUi.clear();
  nftKey = null;
  if ($("en-send")) pickEvmNft(null);
  for (const id of ["e-main", "e-gas", "e-setup", "e-take", "e-send", "e-rekey", "e-last", "e-load", "e-rw", ...["e-dock", "e-tokpane", "e-keys", "e-mspane"].filter((x) => $(x)), ...($("e-br") ? ["e-br"] : []), ...($("e-sw") ? ["e-sw"] : [])]) hide(id, true);
  if ($("es-st")) { $("es-st").textContent = ""; $("es-amt").value = ""; }
  $("e-bal").textContent = $("e-state").textContent = "…";
  $("e-ok").textContent = $("e-err").textContent = "";
  for (const id of ["e-addr", "e-gas-addr", "e-gas-bal", "e-toks", "e-asset", ...($("e-raddr") ? ["e-raddr"] : [])]) $(id).textContent = "";
  for (const id of ["e-to", "e-amt", "e-tok"]) $(id).value = "";
  MSV.hideAll();
  SF.hideAll();
  BR.stopEvm();
  queueMicrotask(repaint);
  if ($("eb-st")) $("eb-st").textContent = "";
}

export function stop() {
  if (chain) { if (chain.master) chain.master.fill(0); chain.fee = 0n; }
  chain = null; status = null; tokens = []; loading = null;
  BTC.close();
  PFU.stop();
  if (!available()) return;
  clearCard();
}

export async function forget(id) {
  BTC.forgetLast(id);
  if (!available()) return;
  const prefix = `${id}:evm:`;
  for (const r of await store.all()) if (typeof r.id === "string" && r.id.startsWith(prefix)) await store.del(r.id);
  try {
    const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith(`opeq:evm-tokens:${id}:`) || k.startsWith(`opeq:evm-ms:${id}:`) || k === `opeq:evm-recent:${id}`);
    if (keys.length) await chrome.storage.local.remove(keys);
  } catch {}
}

async function macFor(master) {
  const raw = sha256(new TextEncoder().encode("opeq/evm/records/v1"), master);
  try { return await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }
  finally { raw.fill(0); }
}

async function open() {
  const s = ui.session();
  if (!s) return;
  const n = net();
  if (chain && chain.vaultId === s.id && chain.id === n.chainId) return refresh();
  if (loading) return loading;
  loading = (async () => {
    if (chain && chain.master) chain.master.fill(0);
    chain = new EvmChain({ chain: n, store, macKey: await macFor(s.master), legacyMac: s.macKey, vaultId: s.id, master: s.master.slice(), compute: ui.compute });
    hide("e-load", false);
    try {
      await chain.loadIdentity((p) => { $("e-load-bar").style.width = `${Math.round(p * 100)}%`; });
    } finally { hide("e-load", true); }
    $("e-addr").textContent = chain.account;
    if ($("e-raddr")) $("e-raddr").textContent = chain.account;
    $("e-gas-addr").textContent = chain.feeAddress;
    $("e-explorer").href = explorer("address", chain.account);
    $("e-note").textContent = `Receive only on ${NETS.map((x) => x.name).join(", ").replace(/, ([^,]*)$/, " or $1")}. Funds sent to this address on any other network cannot be used. Before a large deposit, send a small test amount: some exchanges cannot withdraw to smart-account addresses like this one.`;
    hide("e-main", false);
    hide("e-gas", false);
    PFU.evmReady();
    if ($("e-dock")) hide("e-dock", false);
    await refresh();
  })();
  try { await loading; } finally { loading = null; syncDock(); }
}

async function refresh() {
  if (!chain) return;
  const c = chain;
  await c.tidy();
  const s = await c.status();
  if (c !== chain) return;
  status = s;
  const sym = c.chain.symbol;
  $("e-bal").textContent = formatUnits(s.bal, 18);
  $("e-sym").textContent = sym;
  $("e-gas-bal").textContent = `${formatUnits(s.feeBal, 18)} ${sym}`;
  c.gasSurplus().then((x) => { if (c === chain) hide("e-sweep", !(x > 0n && s.state === "ready")); }).catch(() => hide("e-sweep", true));
  c.waiting().then((x) => {
    if (c !== chain) return;
    hide("e-unstick", !x);
    if (x && $("e-gas-top") && $("e-gas").parentNode !== $("e-gas-top")) $("e-gas-top").append($("e-gas"));
  }).catch(() => hide("e-unstick", true));
  $("e-gas").classList.toggle("low", s.feeBal === 0n);
  $("e-state").textContent = { setup: s.st.deployed ? "needs setup" : "not set up", finish: "setup not finished", ready: "active", adopt: "finishing a rekey", other: "other device" }[s.state];
  $("e-tree").textContent = s.state === "ready" ? `tree ${s.st.epoch}` : "–";
  $("e-left").textContent = s.state === "ready" ? String(s.left) : "–";
  hide("e-setup", s.state !== "setup" && s.state !== "finish");
  $("e-setup-go").textContent = s.state === "finish" ? "Finish setup" : "Set up";
  hide("e-take", s.state !== "other");
  hide("e-send", s.state !== "ready");
  for (const id of ["e-tokpane", "e-keys", "e-mspane"]) if ($(id)) hide(id, s.state !== "ready");
  const gas = $("e-gas"), home = $(s.state !== "ready" || s.feeBal === 0n ? "e-gas-top" : "e-gas-home");
  if (home && gas.parentNode !== home) home.append(gas);
  hide("e-rekey", s.state !== "ready");
  if ($("e-br")) { hide("e-br", s.state !== "ready"); if (bridgePaint) bridgePaint(); }
  if ($("e-sw")) { hide("e-sw", s.state !== "ready"); if (swapPaint && s.state === "ready") swapPaint(); }
  hide("e-rw", !(s.state === "ready" && s.left <= REKEY_SOON));
  syncDock();
  const p = s.state === "ready" && s.r && s.r.pending;
  hide("e-pend", !p);
  if (p) $("e-pend-text").textContent = `A transfer you signed may still go through until ${new Date(p.deadline * 1000).toLocaleTimeString()}. New sends wait until it confirms, that time passes, or you cancel it.`;
  $("e-rw-text").textContent = `${s.left} signatures left on this network's key tree. Rekey soon, it takes one transaction.`;
  await refreshTokens();
  if (c === chain) refreshNfts().catch(() => {});
  if (c === chain) await MSV.refresh(s.state === "ready").catch((e) => { $("e-err").textContent = e.message; });
  if (c === chain) await SF.refresh(s.state === "ready").catch((e) => { $("e-err").textContent = e.message; });
}

let nftUi = null, nftKey = null, nftAt = 0;
function pickEvmNft(x) {
  hide("en-send", !x);
  $("en-ok").textContent = $("en-err").textContent = "";
  if (!x) return;
  $("en-pick").textContent = x.collectionName && x.collectionName !== NF.label(x) ? `${NF.label(x)}, ${x.collectionName}` : NF.label(x);
  hide("en-amt-row", !(x.kind === "erc1155" && x.balance > 1n));
  $("en-amt").value = "1";
}

async function refreshNfts(force = false) {
  const c = chain, box = $("en-box");
  if (!box) return;
  const on = !!c && !!NET.mainnet && !!NET.prices && NF.EVM_NETS.has(c.id) && !!status && status.state === "ready";
  hide("en-box", !on);
  if (!on) return;
  if (!nftUi) nftUi = nftView({ grid: $("en-grid"), more: $("en-more"), status: $("en-st"), warn: $("en-warn"), base: NET.prices, onPick: pickEvmNft });
  const key = `${c.id}:${c.account}`;
  if (nftKey !== key) { nftUi.clear(); pickEvmNft(null); }
  else if (!force && Date.now() - nftAt < 60000) return;
  nftKey = key; nftAt = Date.now();
  nftUi.loading();
  try {
    const all = [];
    let page = null;
    for (let i = 0; i < 3; i++) {
      const r = await NF.fetchNfts(NET.prices, c.id, c.account, page);
      all.push(...r.items);
      if (!r.next) break;
      page = r.next;
    }
    if (chain === c) nftUi.set(all);
  } catch (e) {
    if (chain === c) { nftUi.failed(e.message); nftAt = 0; }
  }
}

const ARC = 5042, ARC_USDC = "0x3600000000000000000000000000000000000000", ZERO_ADDR = "0x0000000000000000000000000000000000000000";
const tokMeta = new Map();

async function refreshTokens() {
  const c = chain;
  const pin = UNI[c.id] ? UNI[c.id].stable : null;
  const list = [...(pin ? [pin] : []), ...(await loadTokens()).filter((a) => a !== pin)];
  const found = [];
  for (const a of list) {
    const key = `${c.id}:${a}`;
    try {
      if (!tokMeta.has(key)) { const t = await c.token(a); tokMeta.set(key, { address: t.address, decimals: t.decimals, symbol: t.symbol }); found.push(t); }
      else found.push({ ...tokMeta.get(key), balance: await c.tokenBalance(a) });
    } catch {
      const prev = tokens.find((t) => t.address === a) || (tokMeta.has(key) && { ...tokMeta.get(key), balance: null });
      if (prev) found.push({ ...prev, stale: true });
    }
  }
  if (c !== chain) return;
  tokens = found;
  const box = $("e-toks"), sel = $("e-asset"), keep = sel.value;
  box.textContent = ""; sel.textContent = "";
  const opt = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.append(o); };
  opt("native", `${c.chain.symbol} (${formatUnits(status.bal, 18)})`);
  for (const t of tokens) {
    const amt = t.balance === null ? "?" : formatUnits(t.balance, t.decimals, t.decimals);
    const row = document.createElement("div"); row.className = "tok";
    const left = document.createElement("div");
    const pinned = t.address === pin;
    const st = c.id === HS.CHAIN ? HS.stockOf(t.address) : null;
    const nm = document.createElement("b"); nm.textContent = pinned ? UNI[c.id].stableSymbol : st ? `${st.symbol}, ${st.name} (Robinhood stock token)` : `${t.symbol} (unverified)`;
    const m = document.createElement("span"); m.className = "mint mono"; m.textContent = t.stale ? `${t.address} (balance not refreshed, try again in a minute)` : t.address;
    left.append(nm, m);
    const right = document.createElement("div"); right.className = "mono amt"; right.textContent = amt;
    row.append(left, right); box.append(row);
    opt(t.address, pinned ? `${UNI[c.id].stableSymbol} (${amt})` : st ? `${st.symbol}, ${st.name} (${amt})` : `${t.symbol} ${t.address.slice(0, 6)}…${t.address.slice(-4)} (${amt})`);
  }
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  repaint();
  refreshAgents().catch(() => {});
}

const AG_MAX = 20, AG_GRACE = 10 * 60 * 1000;
const agKey = (c = chain) => `opeq:evm-agents:${c.vaultId}:${c.id}`;
async function loadAgents(c = chain) {
  let list = [];
  try { list = (await chrome.storage.local.get(agKey(c)))[agKey(c)]; } catch {}
  return (Array.isArray(list) ? list : []).filter((x) => x && /^0x[0-9a-f]{40}$/.test(x.agent) && /^0x[0-9a-f]{40}$/.test(x.token)).map((x) => ({ agent: x.agent, token: x.token, t: Number.isFinite(x.t) ? x.t : 0 })).slice(0, AG_MAX * 2);
}
async function editAgents(c, fn) {
  const next = fn(await loadAgents(c));
  try { await chrome.storage.local.set({ [agKey(c)]: next.slice(0, AG_MAX * 2) }); } catch {}
}
const tokName = (a, c = chain) => { const t = tokens.find((x) => x.address === a); const pin = UNI[c.id] && UNI[c.id].stable === a; const st = c.id === HS.CHAIN ? HS.stockOf(a) : null; return pin ? UNI[c.id].stableSymbol : st ? `${st.symbol} (Robinhood stock token)` : t ? `${t.symbol} (unverified)` : `token ${a.slice(0, 6)}…${a.slice(-4)}`; };

async function refreshAgents() {
  const c = chain;
  const sel = $("ea-sel"), keep = sel.value;
  sel.textContent = "";
  for (const t of tokens) { const o = document.createElement("option"); o.value = t.address; o.textContent = tokName(t.address, c); sel.append(o); }
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  const list = await loadAgents(c), live = [], gone = [];
  for (const x of list) {
    const left = await readAllowance(c.rpc, x.token, c.account, x.agent).catch(() => null);
    if (c !== chain) return;
    if (left === 0n && Date.now() - x.t > AG_GRACE) {
      const second = c.check ? await readAllowance(c.check, x.token, c.account, x.agent).catch(() => null) : 0n;
      if (second === 0n) { gone.push(x); continue; }
    }
    live.push({ ...x, left });
  }
  if (gone.length) await editAgents(c, (cur) => cur.filter((y) => !gone.some((g) => g.agent === y.agent && g.token === y.token && g.t === y.t)));
  if (c !== chain) return;
  const box = $("ea-list"); box.textContent = "";
  if (!live.length) { const p = document.createElement("p"); p.className = "hint"; p.textContent = "No agent can spend from this account that this wallet knows of. To stop an agent set up elsewhere, enter its address with a limit of 0."; box.append(p); return; }
  for (const x of live) {
    const t = tokens.find((y) => y.address === x.token);
    const row = document.createElement("div"); row.className = "tok";
    const l = document.createElement("div");
    const nm = document.createElement("b"); nm.textContent = `${tokName(x.token, c)}: ${x.left === null ? "allowance not refreshed" : x.left === 0n ? "nothing left" : `up to ${t ? formatUnits(x.left, t.decimals, t.decimals) : x.left} left`}`;
    const m = document.createElement("span"); m.className = "mint mono"; m.textContent = `agent ${x.agent}`;
    l.append(nm, m);
    const b = document.createElement("button"); b.className = "btn btn-line btn-sm"; b.type = "button"; b.textContent = "Remove";
    b.addEventListener("click", () => ui.guard("ea-err", "ea-ok", () => setAllowance(x.agent, x.token, 0n)));
    row.append(l, b); box.append(row);
  }
}

async function setAllowance(agent, token, value, shown) {
  const c = chain;
  const t = tokens.find((y) => y.address === token);
  if (value > 0n && !t) throw new Error("add this token to the account first");
  const name = tokName(token, c), short = `${agent.slice(0, 6)}…${agent.slice(-4)}`;
  const old = await readAllowance(c.rpc, token, c.account, agent);
  const calls = [];
  if (value > 0n && old > 0n) { const z = approveCall(token, agent, 0n); calls.push({ to: z.to, value: 0n, data: z.data }); }
  const call = approveCall(token, agent, value);
  calls.push({ to: call.to, value: 0n, data: call.data });
  const notes = [{ text: "Signed with one quantum-resistant one-time key." }];
  const top = await c.topupPlan(0n);
  if (top) { calls.push({ to: c.feeAddress, value: top, data: new Uint8Array(0) }); notes.push({ text: `Your gas key is running low, so this transaction also moves ${formatUnits(top, 18, 8)} ${c.chain.symbol} to it for future network fees.` }); }
  let title;
  const fmt = (v) => (t ? formatUnits(v, t.decimals, t.decimals) : String(v));
  if (value > 0n) {
    title = `Allow agent ${short} to take up to ${shown} ${name}`;
    notes.push({ text: "The agent can take tokens up to this limit without asking you again and pay anyone with them, until the limit is used up or you remove it. Only allow a key you control.", warn: true });
    notes.push({ text: `The agent pays network fees for taking tokens from its own address, so it needs a little ${c.chain.symbol}.` });
    if (old > 0n) notes.push({ text: `This agent can already take ${fmt(old)} ${name}. The old limit is set to zero and the new one set in the same transaction, but if the agent takes the old limit before this confirms, it also gets the new one.`, warn: true });
    if (t && t.balance !== null && value > t.balance) notes.push({ text: `The limit is more than the ${fmt(t.balance)} ${name} in the account.`, warn: true });
  } else {
    title = `Stop agent ${short} from taking ${name}`;
    if (old === 0n) notes.push({ text: "This agent currently has no allowance on this token. The transaction sets it to zero anyway." });
  }
  const rows = [["Agent", agent, true], ["Token contract", token, true], ...(value > 0n ? [["Spending limit", `${shown} ${name}`]] : old > 0n ? [["Allowance now", `${fmt(old)} ${name}`]] : []), ["Network fee", await feeText(EXEC_GAS)]];
  if (c !== chain) throw new Error("the network changed, nothing was signed");
  if (!(await ui.ask({ ...tag(), title, rows, notes }, value > 0n ? "Allow" : "Remove"))) return;
  if (c !== chain) throw new Error("the network changed, nothing was signed");
  const res = await c.execute(calls, (h) => last(`${title} sent.`, h));
  last(`${title} confirmed.`, res.hash);
  await editAgents(c, (cur) => { const rest = cur.filter((x) => !(x.agent === agent && x.token === token)); return value > 0n ? [...rest, { agent, token, t: Date.now() }] : rest; });
  if (c === chain) $("ea-ok").textContent = value > 0n ? `agent ${short} may take up to ${shown} ${name}` : `agent ${short} can no longer take ${name}`;
  await refresh();
}

function progressTo(id) {
  bar(id, 0);
  return (p) => bar(id, p);
}

async function feeText(gas, minFee = 0n) {
  const f = await chain.fees();
  const fee = f.maxFeePerGas > minFee ? f.maxFeePerGas : minFee;
  chain.cap = fee * 2n;
  return `up to ${formatUnits(gas * fee, 18, 8)} ${chain.chain.symbol}, paid by the gas key`;
}

function tag() { return { tag: NET.mainnet ? `${chain.chain.name} mainnet, real funds` : `${chain.chain.name}, test funds` }; }

async function recipient(text) {
  const to = checkAddress(text);
  if (to === chain.account) throw new Error("that is this EVM account's own address");
  if (to === chain.feeAddress.toLowerCase()) throw new Error("that is your gas key. It only pays network fees and is not quantum-safe, so never keep savings there");
  if (to === factoryAddress()) throw new Error("that is the OPEQ factory contract, not a wallet");
  if (to === msFactoryAddress()) throw new Error("that is the OPEQ multisig factory contract, not a wallet");
  const code = await chain.rpc.code(to);
  return code !== "0x" ? "This address is a contract, not a plain wallet. Make sure it can receive this asset." : "";
}

function bind() {
  const btn = $("chain-btn"), menu = $("chain-menu");
  const choices = CHOICES();
  const paint = () => {
    const c = choices.find((x) => x.v === picked);
    icon($("chain-ico"), c);
    $("chain-name").textContent = c.name;
    $("chain-tag").textContent = c.tag;
    hide("chain-tag", !c.tag);
    for (const li of menu.children) li.setAttribute("aria-selected", String(li.dataset.v === picked));
  };
  menu.textContent = "";
  for (const c of choices) {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.dataset.v = c.v;
    li.tabIndex = -1;
    const i = document.createElement("i"); icon(i, c);
    const nm = document.createElement("span"); nm.className = "chain-name"; nm.textContent = c.name;
    li.append(i, nm);
    if (c.tag) { const t = document.createElement("em"); t.className = "chain-tag"; t.textContent = c.tag; li.append(t); }
    menu.append(li);
  }
  let saved = null;
  try { saved = localStorage.getItem(CHAIN_KEY); } catch {}
  if (choices.some((c) => c.v === saved)) picked = saved;
  const showBar = () => hide("chainbar", $("v-wallet").classList.contains("hidden"));
  showBar();
  paint();
  mode();
  const tryOpen = () => {
    if (picked === "sol" || !ui.session() || $("v-wallet").classList.contains("hidden")) return;
    if (btcOn()) { BTC.background(BTC.open); return; }
    if (ui.busy()) { setTimeout(tryOpen, 400); return; }
    ui.guard("e-err", null, open);
  };
  const close = (focus) => { hide("chain-menu", true); btn.setAttribute("aria-expanded", "false"); document.removeEventListener("pointerdown", outside, true); if (focus) btn.focus(); };
  const outside = (e) => { if (!$("chainbar").contains(e.target)) close(false); };
  let queued = null, queueTimer = null;
  const choose = (v, keyboard) => {
    close(keyboard);
    if (v === picked) { queued = null; return; }
    if (ui.busy()) {
      queued = v;
      if (!queueTimer) queueTimer = setInterval(() => {
        if (!queued || !ui.session()) { clearInterval(queueTimer); queueTimer = null; queued = null; return; }
        if (ui.busy()) return;
        clearInterval(queueTimer); queueTimer = null;
        const next = queued; queued = null;
        choose(next, false);
      }, 400);
      return;
    }
    picked = v;
    try { localStorage.setItem(CHAIN_KEY, v); } catch {}
    $("e-ok").textContent = $("e-err").textContent = "";
    if (chain && chain.master) chain.master.fill(0);
    chain = null; status = null; tokens = [];
    BTC.close();
    clearCard();
    paint();
    mode();
    tryOpen();
  };
  btn.addEventListener("click", () => {
    if (!menu.classList.contains("hidden")) { close(true); return; }
    hide("chain-menu", false);
    btn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", outside, true);
    const cur = [...menu.children].find((li) => li.dataset.v === picked) || menu.firstElementChild;
    cur.focus({ focusVisible: false });
  });
  menu.addEventListener("click", (e) => { const li = e.target.closest("li"); if (li) choose(li.dataset.v, e.detail === 0); });
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.children], i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
    else if ((e.key === "Enter" || e.key === " ") && i >= 0) { e.preventDefault(); choose(items[i].dataset.v, true); }
    else if (e.key === "Tab") close(false);
  });
  document.addEventListener("opeq:view", (e) => { showBar(); if (e.detail !== "v-wallet") close(false); else setTimeout(tryOpen, 0); });
  btn.title = "Switch network";
  $("e-refresh").addEventListener("click", () => ui.guard("e-err", null, refresh));
  if ($("e-lock")) $("e-lock").addEventListener("click", () => { if (!ui.busy()) ui.lock(); });
  balRow($("e-amt"), () => {
    if (!chain || !status) return null;
    const a = $("e-asset").value;
    if (a === "native") return held(status.bal, 18, chain.chain.symbol);
    const t = tokens.find((x) => x.address === a);
    const pin = UNI[chain.id] && UNI[chain.id].stable === a;
    return t && t.balance !== null ? held(t.balance, t.decimals, pin ? UNI[chain.id].stableSymbol : t.symbol) : null;
  }, [$("e-asset")]);
  if ($("e-rcopy")) $("e-rcopy").addEventListener("click", (e) => ui.copyTo(e.currentTarget, chain.account, "EVM address copied"));
  $("e-copy").addEventListener("click", (e) => ui.copyTo(e.currentTarget, chain.account, "EVM address copied"));
  $("e-gas-copy").addEventListener("click", (e) => ui.copyTo(e.currentTarget, chain.feeAddress, "gas key address copied"));

  $("e-setup-go").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    const fresh = (await chain.rpc.code(chain.factory)) === "0x";
    const deployed = status && status.st.deployed;
    const finishing = status && status.state === "finish";
    const gas = (fresh ? SETUP_GAS.factory : 0n) + (deployed ? 0n : SETUP_GAS.account) + REKEY_GAS * (finishing ? 1n : 2n);
    if (!(await ui.ask({ ...tag(), title: `Set up on ${chain.chain.name}`,
      rows: [["Your EVM address", chain.account, true], ["Network fee", await feeText(gas)]],
      notes: [{ text: `${((n) => (n === 1 ? "One transaction" : `Up to ${n} transactions`))((finishing ? 1 : 2) + (fresh ? 1 : 0) + (deployed ? 0 : 1))} from your gas key.${fresh ? " The first one installs the OPEQ factory on this network, once for everyone." : ""}` }, { text: "This builds key trees for this network and ends on one that only this device knows. It takes about 40 seconds." }] }, "Set up"))) return;
    $("e-setup-step").textContent = "";
    try {
      await chain.setup(progressTo("e-setup-prog"), (m) => { $("e-setup-step").textContent = m.charAt(0).toUpperCase() + m.slice(1); });
    } finally { bar("e-setup-prog", null); $("e-setup-step").textContent = ""; }
    $("e-ok").textContent = `set up on ${chain.chain.name}`;
    ui.log(`EVM account ready on ${chain.chain.name}`, "ok");
    await refresh();
  }));

  $("e-take-go").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    if (!(await ui.ask({ ...tag(), title: "Use on this device",
      rows: [["Network fee", await feeText(REKEY_GAS)]],
      notes: [{ text: `This sends one rekey transaction on ${chain.chain.name}. Any other copy of these words stops signing on this network until it does the same.`, warn: true }] }, "Use here"))) return;
    try { await chain.takeover(progressTo("e-take-prog"), (h) => last("Rekey sent.", h)); } finally { bar("e-take-prog", null); }
    $("e-ok").textContent = "this device now signs on this network";
    ui.log(`EVM: this device now signs on ${chain.chain.name}`, "ok");
    await refresh();
  }));

  const rekey = () => ui.guard("e-err", "e-ok", async () => {
    if (!(await ui.ask({ ...tag(), title: "Move to a fresh key tree", rows: [["Network fee", await feeText(REKEY_GAS)]],
      notes: [{ text: "Your address, balance and words stay the same. This sends one transaction." }] }, "Rekey"))) return;
    try { await chain.rekey(progressTo("e-rekey-prog"), (h) => last("Rekey sent.", h)); } finally { bar("e-rekey-prog", null); }
    $("e-ok").textContent = "rekeyed";
    ui.log(`EVM rekeyed on ${chain.chain.name}`, "ok");
    await refresh();
  });
  $("e-rekey-go").addEventListener("click", rekey);
  $("e-sweep").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    const amount = await chain.gasSurplus();
    if (!amount) throw new Error("the gas key holds no more than it needs for future fees");
    if (!(await ui.ask({ ...tag(), title: `Move ${formatUnits(amount, 18, 8)} ${chain.chain.symbol} to your account`, rows: [["To", chain.account, true], ["Network fee", await feeText(60000n)]],
      notes: [{ text: "The gas key keeps enough for about ten future transactions. It is not quantum-safe, so savings belong in your account." }] }, "Move"))) return;
    await chain.sweepGas((h) => last("Move sent.", h));
    $("e-ok").textContent = "moved to your account";
    await refresh();
  }));
  $("e-unstick").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    const f = await chain.fees();
    if (!(await ui.ask({ ...tag(), title: "Unstick the gas key", rows: [["Network fee", `up to ${formatUnits(21000n * f.maxFeePerGas * 3n, 18, 8)} ${chain.chain.symbol}, paid by the gas key`]],
      notes: [{ text: "A transaction from your gas key is waiting in the network. This sends an empty transaction in its place with a higher fee, so the waiting one is dropped." }, { text: "If the waiting one was a transfer, use Cancel it on the account card instead.", warn: true }] }, "Unstick"))) return;
    const res = await chain.unstick((h) => last("Unstick sent.", h));
    $("e-ok").textContent = res.nothing ? "nothing was stuck" : "the gas key is free again";
    await refresh();
  }));
  $("e-pend-go").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    const pend = status && status.r && status.r.pending;
    const boosted = pend && pend.maxFee ? (BigInt(pend.maxFee) * 5n) / 4n + 1n : 0n;
    if (!(await ui.ask({ ...tag(), title: "Cancel the pending transfer", rows: [["Network fee", await feeText(EXEC_GAS, boosted)]],
      notes: [{ text: "This signs an empty transaction with your next one-time key. Once it confirms, the earlier transfer can never go through." }, { text: "If the earlier transfer confirms first, it stands and this one does nothing.", warn: true }] }, "Cancel transfer"))) return;
    const res = await chain.cancelPending((h) => last("Cancel sent.", h));
    $("e-ok").textContent = res.landed ? "the transfer had already gone through, nothing was cancelled" : res.nothing ? "nothing was pending" : "the earlier transfer can no longer go through";
    ui.log(`EVM: pending transfer cancelled on ${chain.chain.name}`, "ok");
    await refresh();
  }));
  $("e-rw-go").addEventListener("click", rekey);

  $("e-tok-go").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    if (chain.id === ARC && String($("e-tok").value).trim().toLowerCase() === ARC_USDC) throw new Error("USDC is Arc's own coin. Its balance already shows at the top, so there is nothing to add");
    const t = await chain.token($("e-tok").value);
    const list = await loadTokens();
    if (!list.includes(t.address)) {
      if (list.length >= TOK_MAX) throw new Error(`at most ${TOK_MAX} tokens per network`);
      await saveTokens([...list, t.address]);
    }
    $("e-tok").value = "";
    $("e-ok").textContent = `added ${t.symbol}`;
    await refreshTokens();
    if (swapPaint && status && status.state === "ready") { hide("e-sw", false); swapPaint(); }
  }));

  $("ea-go").addEventListener("click", () => ui.guard("ea-err", "ea-ok", async () => {
    const agent = checkAddress($("ea-addr").value).toLowerCase();
    if (agent === chain.account || agent === chain.feeAddress) throw new Error("the agent must be a separate key, not this account or its gas key");
    const code = await chain.rpc.code(agent);
    if (code !== "0x") throw new Error(code.startsWith("0xef0100") ? "the agent address delegates to a contract (EIP-7702); use an ordinary address that only signs" : "the agent must be an ordinary address that can sign, not a contract");
    const known = await loadAgents();
    const twin = known.map((x) => x.agent).find((a) => a !== agent && similar(a.slice(2), agent.slice(2)));
    if (twin && !(await ui.ask({ ...tag(), title: "This address looks like one of your agents", rows: [["New address", agent, true], ["Your agent", twin, true]], notes: [{ text: "Scammers create addresses that start and end like ones you use. Compare every character.", warn: true }] }, "It is the right address"))) throw new Error("cancelled: check the agent address");
    await lookalike(agent);
    const token = $("ea-sel").value;
    const t = tokens.find((y) => y.address === token);
    if (!t) throw new Error("choose a token");
    const shown = $("ea-amt").value.trim();
    const v = /^0+(\.0*)?$/.test(shown) ? 0n : parseUnits(shown, t.decimals);
    if (v > 0n && !known.some((x) => x.agent === agent && x.token === token) && known.length >= AG_MAX) throw new Error(`at most ${AG_MAX} agents per network; remove one first`);
    await setAllowance(agent, token, v, shown);
    $("ea-amt").value = ""; $("ea-addr").value = "";
  }));
  if ($("en-go")) $("en-go").addEventListener("click", () => ui.guard("en-err", "en-ok", async () => {
    const c = chain;
    const x = nftUi && nftUi.picked();
    if (!c || !x || nftKey !== `${c.id}:${c.account}`) throw new Error("pick an NFT first");
    const to = checkAddress($("en-to").value);
    if (to === x.contract) throw new Error("that is the NFT's own contract. NFTs sent there are usually lost for good. Use the receiver's wallet address");
    await lookalike(to);
    const warn = await recipient(to);
    let amount = 1n;
    if (x.kind === "erc1155") {
      const t = $("en-amt").value.trim();
      if (!/^\d{1,30}$/.test(t) || BigInt(t) < 1n) throw new Error("enter how many to send, a whole number");
      amount = BigInt(t);
    }
    const call = NF.evmTransfer(x, c.account, to, amount);
    const inner = await c.callsGas([call]);
    const s = await c.status();
    if (s.state !== "ready") throw new Error("set up this network first");
    const name = NF.label(x);
    const title = `Send ${x.kind === "erc1155" && amount > 1n ? `${amount} × ` : ""}${name} on ${c.chain.name}`;
    const rows = [["NFT contract", x.contract, true], ["Token ID", x.tokenId.toString(), true], ["To", to, true], ["Network fee", await feeText(EXEC_GAS + inner)]];
    const notes = [{ text: "Signed with one quantum-resistant one-time key. The wallet tested this transfer on chain just now." }, { text: "An NFT cannot be taken back once it is sent. Check the address.", warn: true }];
    if (x.spam || NF.looksSpam(x)) notes.push({ text: "This NFT looks like spam. Its contract may do things a normal NFT does not; never visit a site it names.", warn: true });
    if (warn) notes.push({ text: warn, warn: true });
    const top = await c.topupPlan(0n);
    const calls = [call];
    if (top) {
      calls.push({ to: c.feeAddress, value: top, data: new Uint8Array(0) });
      notes.push({ text: `Your gas key is running low, so this transaction also moves ${formatUnits(top, 18, 8)} ${c.chain.symbol} from your account to it for future network fees.` });
    }
    if (!(await ui.ask({ ...tag(), title, rows, notes }, "Send"))) return;
    if (chain !== c) throw new Error("the network changed. Nothing was signed");
    const res = await c.execute(calls, (h) => last(`${title} sent.`, h));
    $("en-ok").textContent = title.replace(/^Send/, "sent");
    last(`${title} confirmed.`, res.hash);
    await remember(to);
    $("en-to").value = "";
    await refresh();
    await refreshNfts(true);
  }));
  $("e-send-go").addEventListener("click", () => ui.guard("e-err", "e-ok", async () => {
    const asset = $("e-asset").value;
    const to = checkAddress($("e-to").value);
    await lookalike(to);
    const warn = await recipient(to);
    const s = await chain.status();
    let calls, title, rows, sent = null, fakeNote = "";
    if (asset === "native") {
      const v = parseUnits($("e-amt").value, 18);
      if (v > s.bal) throw new Error(`not enough ${chain.chain.symbol}: the account holds ${formatUnits(s.bal, 18)}`);
      calls = [{ to, value: v, data: new Uint8Array(0) }];
      title = `Send ${formatUnits(v, 18, 18)} ${chain.chain.symbol} on ${chain.chain.name}`;
      rows = [["To", to, true]];
    } else {
      const t = await chain.token(asset);
      if (to === t.address) throw new Error(`that is the ${t.symbol} token contract itself. Tokens sent there are usually lost for good. Use the receiver's wallet address`);
      const v = parseUnits($("e-amt").value, t.decimals);
      if (v > t.balance) throw new Error(`not enough ${t.symbol}: the account holds ${formatUnits(t.balance, t.decimals, t.decimals)}`);
      calls = [{ to: t.address, value: 0n, data: encodeErc20Transfer(to, v) }];
      sent = { token: t.address, value: v, before: t.balance };
      const fake = t.symbol.toUpperCase() === chain.chain.symbol.toUpperCase();
      title = `Send ${formatUnits(v, t.decimals, t.decimals)} ${t.symbol}${fake ? " token" : ""} on ${chain.chain.name}`;
      if (fake) fakeNote = `This is a token contract that calls itself ${t.symbol}. It is not ${chain.chain.symbol}, the network's own coin.`;
      rows = [["To", to, true], ["Token contract", t.address, true]];
    }
    rows.push(["Network fee", await feeText(EXEC_GAS)]);
    const notes = [{ text: "Signed with one quantum-resistant one-time key." }];
    const top = await chain.topupPlan(asset === "native" ? calls[0].value : 0n);
    if (top) {
      calls.push({ to: chain.feeAddress, value: top, data: new Uint8Array(0) });
      notes.push({ text: `Your gas key is running low, so this transaction also moves ${formatUnits(top, 18, 8)} ${chain.chain.symbol} from your account to it for future network fees.` });
    }
    if (asset !== "native") notes.push({ text: "Anyone can create a token with any name. Check the token contract above against the project's official site.", warn: true });
    if (fakeNote) notes.push({ text: fakeNote, warn: true });
    if (warn) notes.push({ text: warn, warn: true });
    if (!(await ui.ask({ ...tag(), title, rows, notes }, "Send"))) return;
    const pr = progressTo("e-send-prog");
    pr(0.3);
    let res;
    try { res = await chain.execute(calls, (h) => { pr(0.7); last(`${title} sent.`, h); }); } finally { bar("e-send-prog", null); }
    $("e-ok").textContent = title.replace(/^Send/, "sent");
    last(`${title} confirmed.`, res.hash);
    await remember(to);
    if (sent && res.hash && !res.byOther) {
      const after = await chain.tokenBalance(sent.token).catch(() => null);
      if (after !== null && after > sent.before - sent.value) $("e-err").textContent = "The transaction went through, but your token balance did not drop by the amount sent. The tokens may not have moved; check the explorer before sending again.";
    }
    $("e-amt").value = "";
    await refresh();
  }));
}

export function init(api) {
  if (!available()) {
    if ($("chainbar")) $("chainbar").remove();
    if ($("evm-view")) $("evm-view").remove();
    return;
  }
  ui = api;
  BTC.init(api);
  PFU.init({ session: () => ui.session(), evmHoldings: holdingsAll, btcLast: (id) => BTC.lastScan(id), chainInfo });
  bind();
  if (NET.bridge && $("e-br")) {
    BR.initEvm({
      $, NET, chain: () => chain, tag, feeText, last,
      ask: (m, y) => ui.ask(m, y),
      guard: (fn) => ui.guard("e-err", "e-ok", fn),
      ok: (t) => { $("e-ok").textContent = t; },
      refreshMain: () => refresh(),
      done: () => { refresh().catch(() => {}); },
      owner: () => ui.session(),
      log: (t, k) => ui.log(t, k),
      onChain: (f) => { bridgePaint = f; },
      myAddress: async (to) => {
        if (to === 792703809) return { address: b58encode(ui.session().wallet) };
        const a = await accountOn(to);
        return { address: a.address, note: notReady(a) };
      },
    });
  } else if ($("e-br")) $("e-br").remove();
  if ($("e-sw")) {
    SW.initEvmSwap({
      $, hide, chain: () => chain, tag, feeText, last,
      ask: (m, y) => ui.ask(m, y),
      guard: (fn) => ui.guard("e-err", "e-ok", fn),
      ok: (t) => { $("e-ok").textContent = t; },
      refreshMain: () => refresh(),
      log: (t, k) => ui.log(t, k),
      tokens: () => loadTokens(),
      addToken: async (cc, a) => {
        const key = `opeq:evm-tokens:${cc.vaultId}:${cc.id}`;
        let list = [];
        try { list = (await chrome.storage.local.get(key))[key]; } catch {}
        list = (Array.isArray(list) ? list : []).filter((x) => typeof x === "string" && /^0x[0-9a-f]{40}$/.test(x));
        if (list.includes(a)) return true;
        if (list.length >= TOK_MAX) return false;
        try { await chrome.storage.local.set({ [key]: [...list, a] }); } catch { return false; }
        if (cc === chain) refreshTokens().catch(() => {});
        return true;
      },
      onChain: (f) => { swapPaint = f; },
    });
  }
  const msCtx = {
    $, hide, chain: () => chain, tag, feeText, last, explorer, lookalike, recipient, remember,
    ask: (m, y) => ui.ask(m, y),
    guard: (fn) => ui.guard("e-err", "e-ok", fn),
    busy: () => ui.busy(),
    ok: (t) => { $("e-ok").textContent = t; },
    copy: (el, text, msg) => ui.copyTo(el, text, msg),
    refreshMain: () => refresh(),
    tokens: () => loadTokens(),
    kv: {
      get: async (k) => { try { return (await chrome.storage.local.get(k))[k]; } catch { return null; } },
      set: async (k, v) => { try { await chrome.storage.local.set({ [k]: v }); } catch {} },
    },
  };
  MSV.init(msCtx);
  SF.init(msCtx);
  initDock();
}

let dockTabs = [], dockPick = null;

function initDock() {
  const dock = $("e-dock");
  if (!dock) return;
  dockTabs = [...dock.querySelectorAll(".tab")].filter((t) => {
    if ($(t.getAttribute("aria-controls"))) return true;
    t.remove();
    return false;
  });
  dockPick = (t) => {
    for (const x of dockTabs) {
      const on = x === t;
      x.setAttribute("aria-selected", String(on));
      x.tabIndex = on ? 0 : -1;
      $(x.getAttribute("aria-controls")).classList.toggle("ev-off", !on);
    }
  };
  const shown = () => dockTabs.filter((t) => !t.hidden);
  for (const t of dockTabs) {
    t.addEventListener("click", () => dockPick(t));
    t.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const list = shown(), i = list.indexOf(t);
      const n = list[(i + (e.key === "ArrowRight" ? 1 : list.length - 1)) % list.length];
      dockPick(n); n.focus();
    });
  }
  syncDock();
}

function syncDock() {
  if (!dockPick) return;
  for (const t of dockTabs) t.hidden = $(t.getAttribute("aria-controls")).classList.contains("hidden");
  const cur = dockTabs.find((t) => t.getAttribute("aria-selected") === "true");
  if (cur && !cur.hidden) { dockPick(cur); return; }
  const first = dockTabs.find((t) => !t.hidden);
  if (first) dockPick(first);
}
