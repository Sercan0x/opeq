import * as L from "/lib/legacy.js";
import * as S from "/lib/script.js";
import { sha256 } from "/lib/sha256.js";
import { match, looksLike, spendKind, annotate, scriptHashOk, KNOWN } from "/lib/pqmatch.js";

const $ = (id) => document.getElementById(id);
const APIS = { main: ["https://mempool.space/api", "https://blockstream.info/api"], signet: ["https://mempool.space/signet/api", "https://blockstream.info/signet/api"], testnet4: ["https://mempool.space/testnet4/api"] };
const WEB = { main: "https://mempool.space", signet: "https://mempool.space/signet", testnet4: "https://mempool.space/testnet4" };
const NAMES = { main: "Bitcoin", signet: "Signet", testnet4: "Testnet4" };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const MAX_INPUTS = 50;
const FAMILY = Object.fromEntries(KNOWN.map((t) => [t.id, `${t.name}, ${t.level}`]));
FAMILY["qsb-family"] = "QSB family";
FAMILY["pqsb-like"] = "PQSB-style script";
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
const btc = (sats) => (sats === null || sats === undefined ? "?" : `${(Number(sats) / 1e8).toFixed(8).replace(/0+$/, "").replace(/\.$/, "")} BTC`);
const short = (h) => `${h.slice(0, 10)}...${h.slice(-6)}`;
const txidOf = (tx) => L.hex(sha256(sha256(L.serializeLegacy(tx))).reverse());
let net = "main";

async function get(path, json) {
  let last = null;
  for (const base of APIS[net]) {
    try {
      const r = await fetch(base + path, { redirect: "error", signal: AbortSignal.timeout(15000) });
      if (r.status === 404 || r.status === 400) { last = Object.assign(new Error("not found"), { missing: true }); continue; }
      if (!r.ok) { last = new Error(`the Bitcoin server answered ${r.status}`); continue; }
      if (Number(r.headers.get("content-length") || 0) > 4_000_000) { last = new Error("the answer is too large"); continue; }
      const t = await r.text();
      if (t.length > 4_000_000) { last = new Error("the answer is too large"); continue; }
      return json ? JSON.parse(t) : t.trim();
    } catch (e) { last = e.missing ? e : new Error("could not reach the Bitcoin servers"); }
  }
  throw last;
}

async function local(path) {
  const r = await fetch(path, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("the explorer index did not answer");
  return r.json();
}

function link(href, text) { const a = el("a", null, text); a.href = href; a.dataset.nav = "1"; return a; }
const txHref = (id) => `/tx/${id}?net=${net}`;

function show(view) { for (const v of ["v-home", "v-tx", "v-addr"]) $(v).classList.toggle("hidden", v !== view); }

async function home() {
  show("v-home");
  document.title = "OPEQ Quantum Explorer";
  const stats = $("stats"), rec = $("recent");
  stats.replaceChildren(); rec.replaceChildren();
  let s, r;
  try { [s, r] = await Promise.all([local(`/api/stats?net=${net}`), local(`/api/recent?net=${net}&limit=40`)]); }
  catch (e) { $("err").textContent = e.message; return; }
  const sum = (kind) => s.rows.filter((x) => x.kind === kind).reduce((a, x) => ({ n: a.n + x.n, sats: a.sats + x.sats }), { n: 0, sats: 0 });
  const sp = sum("spend"), lk = sum("lock");
  const card = (big, label, note) => { const c = el("div", "stat"); c.append(el("b", null, big), el("span", null, label)); if (note) c.append(el("em", null, note)); return c; };
  stats.append(card(String(sp.n), "hash-puzzle spends", `${btc(sp.sats)} moved`), card(String(lk.n), "hash-puzzle locks seen", `${btc(lk.sats)} locked at the time`), card(btc(s.openLocks.sats), "still locked", `${s.openLocks.n} open lock${s.openLocks.n === 1 ? "" : "s"} with a visible script`), card(String(s.rows.filter((x) => x.kind === "spend" && x.family.startsWith("pqsb-segwit")).reduce((n, x) => n + x.n, 0)), "SegWit vault withdrawals", "PQSB with pins, OPEQ's default"));
  if (!r.events.length) { const tr = el("tr"); const td = el("td", null, s.live ? "No hash-puzzle locks or spends in the scanned blocks yet." : "This network has no list. Search a transaction id to check it."); td.colSpan = 5; tr.append(td); rec.append(tr); }
  for (const e of r.events) {
    const tr = el("tr");
    const ev = el("td"); ev.append(el("span", `pill ${e.kind}`, e.kind === "lock" ? "Lock" : "Spend"));
    const tdx = el("td"); tdx.append(link(txHref(e.txid), short(e.txid)));
    tr.append(el("td", null, Number(e.height).toLocaleString("en-US")), ev, el("td", null, FAMILY[e.family] || e.family), el("td", "num", btc(e.value)), tdx);
    rec.append(tr);
  }
  $("indexed").textContent = !s.live ? `${NAMES[net]} is not indexed. Search any ${NAMES[net]} transaction id above to check it.` : s.indexed ? `Scanned ${s.from ? `from block ${Number(s.from).toLocaleString("en-US")} ` : ""}up to block ${Number(s.indexed.height).toLocaleString("en-US")} on ${NAMES[net]}, updated ${new Date(s.indexed.updated).toLocaleString("en-US")}. New blocks are scanned every two minutes.` : "Indexing has not started on this network yet.";
}

async function analyse(txid) {
  const hex = await get(`/tx/${txid}/hex`);
  const raw = L.unhex(hex);
  const tx = L.parseTx(raw);
  if (txidOf(tx) !== txid) throw new Error("the Bitcoin server sent a transaction that does not match this id");
  if (tx.ins.length > MAX_INPUTS) throw new Error(`this transaction has ${tx.ins.length} inputs; this page checks up to ${MAX_INPUTS}`);
  const coinbase = tx.ins.length === 1 && /^0+$/.test(L.hex(tx.ins[0].txid)) && tx.ins[0].vout === 0xffffffff;
  let status = null;
  try { status = await get(`/tx/${txid}/status`, true); } catch {}
  const prevs = [], cache = new Map();
  let inSum = 0n;
  if (!coinbase) for (const [i, inp] of tx.ins.entries()) {
    const pid = L.hex(inp.txid.slice().reverse());
    if (!cache.has(pid)) { const p = L.parseTx(L.unhex(await get(`/tx/${pid}/hex`))); if (txidOf(p) !== pid) throw new Error("a Bitcoin server sent a funding transaction that does not match its id"); cache.set(pid, p); }
    const out = cache.get(pid).outs[inp.vout];
    if (!out) throw new Error(`input ${i + 1} points at an output that does not exist`);
    prevs.push(out); inSum += out.value;
  }
  const outSum = tx.outs.reduce((n, o) => n + o.value, 0n);
  const hasWitness = tx.ins.some((x) => x.witness && x.witness.length);
  const vsize = hasWitness ? Math.ceil((L.serializeLegacy(tx).length * 3 + L.serializeWitness(tx).length) / 4) : raw.length;
  const inputs = coinbase ? [] : tx.ins.map((inp, i) => {
    const spk = prevs[i].script, kind = spendKind(spk);
    let script = kind === "p2wsh" && inp.witness && inp.witness.length ? inp.witness[inp.witness.length - 1] : kind === "bare" ? spk : null;
    if (kind === "p2wsh" && script && !scriptHashOk(script, spk)) script = null;
    const fam = script ? match(script, kind === "p2wsh") : null;
    const pattern = script && !fam ? looksLike(script) : null;
    let verdict = null;
    if (fam || pattern) {
      const flags = kind === "p2wsh" ? S.CONSENSUS : S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT);
      try { const v = S.verifyScript(inp.scriptSig, spk, flags, { tx, index: i, amount: prevs[i].value, witness: inp.witness }); verdict = v.ok ? { ok: true } : { ok: false, error: v.error }; }
      catch (e) { verdict = { ok: false, error: e.message }; }
    }
    return { i, kind, fam, pattern, verdict, script, amount: prevs[i].value, items: inp.witness ? inp.witness.length : 0 };
  });
  const locks = tx.outs.map((o, v) => ({ v, o, t: o.script.length >= 3000 ? match(o.script, false) || looksLike(o.script) : null })).filter((x) => x.t);
  return { txid, tx, status, inputs, locks, coinbase, fee: coinbase ? null : inSum - outSum, vsize, size: raw.length };
}

function bytesView(script, t) {
  const d = el("details", "bytes");
  d.append(el("summary", null, `Show the script byte by byte (${script.length.toLocaleString("en-US")} bytes)`));
  const box = el("div", "ops"), table = el("table");
  for (const row of annotate(script, t && t.mod ? t : null)) {
    const tr = el("tr", row.role.startsWith("the owner") || row.role.startsWith("co-signing") ? "var" : row.role.startsWith("exact-length") ? "rule" : "");
    tr.append(el("td", "o", String(row.offset)), el("td", "n", row.name), el("td", "d", row.data ? (row.data.length > 80 ? `${row.data.slice(0, 80)}...` : row.data) : ""), el("td", "r", row.role));
    table.append(tr);
  }
  box.append(table); d.append(box);
  return d;
}

async function txView(txid) {
  show("v-tx");
  document.title = `Transaction ${short(txid)} | OPEQ Quantum Explorer`;
  $("t-title").textContent = "Checking...";
  $("t-say").textContent = ""; $("t-facts").replaceChildren(); $("t-inputs").replaceChildren();
  let r;
  try { r = await analyse(txid); } catch (e) { $("t-title").textContent = "Transaction"; $("err").textContent = e.missing ? `No transaction with this id on ${NAMES[net]}.` : e.message; return; }
  const pq = r.inputs.filter((x) => x.fam);
  const good = pq.filter((x) => x.verdict && x.verdict.ok);
  $("t-title").textContent = pq.length ? (good.length === pq.length ? `Quantum-resistant spend: ${pq.length === 1 ? "1 input" : `${pq.length} inputs`} unlocked by a hash puzzle` : "A hash-puzzle input failed the script check") : r.locks.length ? `Locks coins in ${r.locks.length === 1 ? "a hash-puzzle output" : `${r.locks.length} hash-puzzle outputs`}` : "No hash-puzzle inputs in this transaction";
  if (pq.some((x) => x.fam.bits < 80)) $("t-title").textContent += ", at a test level";
  $("t-say").textContent = pq.length ? "These coins were locked by a hash puzzle. Spending them took a hash search, which Shor's algorithm cannot shortcut; a key alone could not move them." : r.locks.length ? "Its outputs are bare hash-puzzle scripts, visible on chain from the start." : "Every input here was unlocked by a key or by a script this explorer does not recognise as a quantum-resistant design. SegWit vault locks are plain P2WSH outputs, so they only show their puzzle when they are spent.";
  const facts = $("t-facts");
  const fact = (k, v) => facts.append(el("dt", null, k), el("dd", null, v));
  fact("Transaction", r.txid);
  fact("Network", NAMES[net]);
  fact("Status", !r.status ? "unknown" : r.status.confirmed ? `confirmed in block ${Number(r.status.block_height).toLocaleString("en-US")}` : "waiting in the mempool");
  fact("Size", `${r.size.toLocaleString("en-US")} bytes, ${r.vsize.toLocaleString("en-US")} vB`);
  if (r.fee !== null) fact("Fee", `${btc(r.fee)} (${(Number(r.fee) / r.vsize).toFixed(1)} sat/vB)`);
  fact("Inputs and outputs", `${r.tx.ins.length} in, ${r.tx.outs.length} out`);
  const box = $("t-inputs");
  for (const x of r.inputs) {
    const c = el("div", x.fam ? "inp pq" : x.pattern ? "inp maybe" : "inp");
    c.append(el("p", "k", `INPUT ${x.i + 1}   ${btc(x.amount)}`));
    if (x.fam) {
      c.append(el("h3", null, `${x.fam.name}, ${x.fam.level}`));
      c.append(el("p", null, `${x.fam.credit} The script matches the published template opcode by opcode; only the owner's commitments and co-signing key differ.`));
      c.append(el("p", null, `Script ${x.script.length.toLocaleString("en-US")} bytes${x.kind === "p2wsh" ? `, ${x.items} witness items` : ""}.`));
      c.append(el("span", `verdict ${x.verdict.ok ? "ok" : "bad"}`, x.verdict.ok ? "VALID under Bitcoin's script rules" : `INVALID: ${x.verdict.error}`));
      c.append(bytesView(x.script, x.fam));
    } else if (x.pattern) {
      c.append(el("h3", null, x.pattern.name));
      c.append(el("p", null, `${x.pattern.note} It does not match a template this explorer knows, so its level is not shown.`));
      if (x.verdict) c.append(el("span", `verdict ${x.verdict.ok ? "ok" : "bad"}`, x.verdict.ok ? "VALID under Bitcoin's script rules" : `INVALID: ${x.verdict.error}`));
      c.append(bytesView(x.script, null));
    } else {
      c.append(el("h3", null, x.kind === "p2wpkh" || x.kind === "p2pkh" ? "Key spend" : x.kind === "p2tr" ? "Taproot spend" : "Other spend"));
      c.append(el("p", null, x.kind === "p2wpkh" || x.kind === "p2pkh" ? "Unlocked by a signature from an elliptic-curve key. Its public key is now on chain." : "Not a hash-puzzle design this explorer recognises."));
    }
    box.append(c);
  }
  for (const l of r.locks) {
    const c = el("div", l.t.mod ? "inp pq" : "inp maybe");
    c.append(el("p", "k", `OUTPUT ${l.v + 1}   ${btc(l.o.value)}`));
    c.append(el("h3", null, l.t.mod ? `Lock: ${l.t.name}, ${l.t.level}` : `Lock: ${l.t.name}`));
    c.append(el("p", null, l.t.mod ? l.t.credit : l.t.note));
    c.append(bytesView(l.o.script, l.t.mod ? l.t : null));
    box.append(c);
  }
  $("t-link").href = `${WEB[net]}/tx/${r.txid}`;
}

async function addrView(addr) {
  show("v-addr");
  document.title = `Address ${short(addr)} | OPEQ Quantum Explorer`;
  $("a-title").textContent = addr;
  const facts = $("a-facts"), body = $("a-txs");
  facts.replaceChildren(); body.replaceChildren();
  let info, txs;
  try { [info, txs] = await Promise.all([get(`/address/${addr}`, true), get(`/address/${addr}/txs`, true)]); }
  catch (e) { $("err").textContent = e.missing ? `No address like this on ${NAMES[net]}.` : e.message; return; }
  const cs = info.chain_stats || {};
  const fact = (k, v) => facts.append(el("dt", null, k), el("dd", null, v));
  fact("Network", NAMES[net]);
  fact("Received", `${btc(cs.funded_txo_sum || 0)} in ${cs.funded_txo_count || 0} outputs`);
  fact("Sent", `${btc(cs.spent_txo_sum || 0)} in ${cs.spent_txo_count || 0} outputs`);
  fact("Balance", btc((cs.funded_txo_sum || 0) - (cs.spent_txo_sum || 0)));
  fact("Source", "totals as reported by the Bitcoin server; open a transaction to check it");
  fact("Kind", addr.length === 62 || addr.length === 63 ? "P2WSH script address: a SegWit vault shows its puzzle when it is spent" : "address");
  for (const t of (Array.isArray(txs) ? txs : []).slice(0, 50)) {
    let got = 0, sent = 0;
    for (const o of t.vout || []) if (o.scriptpubkey_address === addr) got += o.value;
    for (const i of t.vin || []) if (i.prevout && i.prevout.scriptpubkey_address === addr) sent += i.prevout.value;
    const tr = el("tr"), td = el("td");
    td.append(link(txHref(t.txid), short(t.txid)));
    tr.append(el("td", null, t.status && t.status.confirmed ? Number(t.status.block_height).toLocaleString("en-US") : "mempool"), td, el("td", "num", got ? btc(got) : ""), el("td", "num", sent ? btc(sent) : ""));
    body.append(tr);
  }
}

function route() {
  $("err").textContent = "";
  const q = new URLSearchParams(location.search);
  if (has(APIS, q.get("net"))) net = q.get("net");
  $("net").value = net;
  if (q.get("tx") && location.pathname === "/") { history.replaceState(null, "", `/tx/${q.get("tx")}?net=${net}`); }
  const m = /^\/(tx|address)\/([0-9A-Za-z]{1,100})$/.exec(location.pathname);
  if (m && m[1] === "tx") {
    const id = m[2].toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(id)) { $("err").textContent = "A transaction id is 64 characters of 0-9 and a-f."; return home(); }
    return txView(id);
  }
  if (m && m[1] === "address") return addrView(m[2]);
  return home();
}

function go(path) { history.pushState(null, "", path); route(); window.scrollTo(0, 0); }

document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a[data-nav], a[data-home], #home-link");
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  go(a.hasAttribute("data-home") || a.id === "home-link" ? `/?net=${net}` : a.getAttribute("href"));
});
window.addEventListener("popstate", route);
$("net").addEventListener("change", () => { net = $("net").value; go(`/?net=${net}`); });
$("search").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("q").value.trim();
  if (/^[0-9a-fA-F]{64}$/.test(v)) go(`/tx/${v.toLowerCase()}?net=${net}`);
  else if (/^[0-9A-Za-z]{14,100}$/.test(v)) {
    if (/^(bc1|[13])/.test(v)) net = "main"; else if (/^(tb1|[mn2])/.test(v) && net === "main") net = "signet";
    go(`/address/${v}?net=${net}`);
  } else $("err").textContent = "Paste a transaction id (64 hex characters) or a Bitcoin address.";
});
$("t-copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText(location.href); $("t-copy").textContent = "Copied"; setTimeout(() => { $("t-copy").textContent = "Copy link"; }, 1500); } catch {} });
route();
