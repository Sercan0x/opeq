import * as L from "../../lib/legacy.js";
import * as S from "../../lib/script.js";
import * as Q4 from "../../lib/qv4.js";
import * as Q3 from "../../lib/qv3.js";
import { sha256 } from "../../lib/sha256.js";

const $ = (id) => document.getElementById(id);
const APIS = { main: ["https://mempool.space/api", "https://blockstream.info/api"], signet: ["https://mempool.space/signet/api", "https://blockstream.info/signet/api"] };
const WEB = { main: "https://mempool.space", signet: "https://mempool.space/signet" };
const NAMES = { main: "Bitcoin", signet: "Signet" };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const MAX_INPUTS = 50;
const txidOf = (tx) => L.hex(sha256(sha256(L.serializeLegacy(tx))).reverse());
const btc = (sats) => `${(Number(sats) / 1e8).toFixed(8).replace(/0+$/, "").replace(/\.$/, "")} BTC`;

async function get(net, path) {
  let last = null;
  for (const base of APIS[net]) {
    try {
      const r = await fetch(base + path, { redirect: "error", signal: AbortSignal.timeout(15000) });
      if (r.status === 404 || r.status === 400) { last = Object.assign(new Error("not found"), { missing: true }); continue; }
      if (!r.ok) { last = new Error(`the Bitcoin server answered ${r.status}`); continue; }
      if (Number(r.headers.get("content-length") || 0) > 4_000_000) { last = new Error("the answer is too large"); continue; }
      const t = await r.text();
      if (t.length > 4_000_000) { last = new Error("the answer is too large"); continue; }
      return t;
    } catch (e) { last = e.missing ? e : new Error("could not reach the Bitcoin servers"); }
  }
  throw last;
}

const KNOWN = [
  { scheme: "v4", mod: Q4, params: Q4.LEVELS[88], name: "PQSB SegWit with pins", level: "88-bit", credit: "Espresso Systems' design at its published 88-bit parameters. OPEQ's Standard vaults use it." },
  { scheme: "v4", mod: Q4, params: Q4.LEVELS[96], name: "PQSB SegWit with pins", level: "96-bit", credit: "Espresso Systems' design. OPEQ's Strong vaults use it at 96 bits." },
  { scheme: "v4", mod: Q4, params: Q4.TEST_LEVEL, name: "PQSB SegWit with pins", level: "test level, about 64-bit", credit: "Espresso Systems' design at OPEQ's test-network level." },
  { scheme: "v3", mod: Q3, params: Q3.LEVELS[124], name: "PQSB Legacy", level: "124-bit", credit: "Espresso Systems' design. OPEQ's Maximum vaults use it." },
  { scheme: "v3", mod: Q3, params: Q3.LEVELS[132], name: "PQSB Legacy", level: "132-bit", credit: "Espresso Systems' design. OPEQ's Maximum vaults use it." },
  { scheme: "v3", mod: Q3, params: Q3.LEVELS[140], name: "PQSB Legacy", level: "140-bit", credit: "Espresso Systems' design. OPEQ's Maximum vaults use it." },
  { scheme: "v3", mod: Q3, params: Q3.TEST_LEVEL, name: "PQSB Legacy", level: "test level", credit: "Espresso Systems' design at a test level." },
];

function template(t) {
  if (t.ops) return t;
  const seed = (n) => sha256(new TextEncoder().encode(`opeq explorer template ${n}`));
  const a = L.scriptOps(t.mod.build(seed(1), t.params).script).ops, b = L.scriptOps(t.mod.build(seed(2), t.params).script).ops;
  t.ops = a.map((o, i) => ({ op: o.op, len: o.data ? o.data.length : -1, fixed: o.data && L.hex(o.data) === L.hex(b[i].data) ? L.hex(o.data) : null }));
  return t;
}

function match(script, kind) {
  const { ops, bad } = L.scriptOps(script);
  if (bad) return null;
  for (const t of KNOWN) {
    if ((t.scheme === "v4") !== (kind === "p2wsh")) continue;
    const ref = template(t).ops;
    if (ref.length !== ops.length) continue;
    let ok = true;
    for (let i = 0; i < ref.length && ok; i++) {
      const o = ops[i], r = ref[i];
      if (o.op !== r.op || (o.data ? o.data.length : -1) !== r.len) ok = false;
      else if (r.fixed !== null && L.hex(o.data) !== r.fixed) ok = false;
    }
    if (ok) return t;
  }
  return null;
}

function looksLike(script) {
  const { ops, bad } = L.scriptOps(script);
  if (bad) return null;
  const count = (op) => ops.filter((o) => o.op === op).length;
  if (count(0xa6) > 0 && count(0xab) > 0) return "Looks like the QSB family (StarkWare QSB, Fireblocks PQB)";
  if (count(0xab) >= 4 && count(0x82) >= 4) return "Looks like a PQSB-style script";
  return null;
}

function spendKind(spk) {
  if (spk.length === 34 && spk[0] === 0 && spk[1] === 32) return "p2wsh";
  if (spk.length === 22 && spk[0] === 0 && spk[1] === 20) return "p2wpkh";
  if (spk.length === 34 && spk[0] === 0x51 && spk[1] === 32) return "p2tr";
  if (spk.length === 25 && spk[0] === 0x76 && spk[1] === 0xa9) return "p2pkh";
  if (spk.length === 23 && spk[0] === 0xa9 && spk[22] === 0x87) return "p2sh";
  if (spk.length > 200) return "bare";
  return "other";
}

const KEY_TEXT = {
  p2wpkh: "Unlocked by a signature from an elliptic-curve key. Its public key is now on chain.",
  p2pkh: "Unlocked by a signature from an elliptic-curve key. Its public key is now on chain.",
  p2tr: "Unlocked by a Taproot key or script. The output key was public from the start.",
  p2sh: "A script hash spend, usually unlocked by one or more elliptic-curve keys.",
  p2wsh: "A SegWit script spend that is not a known hash-puzzle design.",
  other: "A spend type this page does not explain.",
  bare: "A large bare script that is not a known hash-puzzle design.",
};

async function check(txid, want) {
  const nets = want === "auto" ? ["main", "signet"] : [want];
  let net = null, hex = null, firstErr = null;
  for (const n of nets) {
    try { hex = await get(n, `/tx/${txid}/hex`); net = n; break; } catch (e) { if (!e.missing && !firstErr) firstErr = e; }
  }
  if (!hex) throw firstErr || new Error(`no transaction with this id on ${nets.map((n) => NAMES[n]).join(" or ")}`);
  const raw = L.unhex(hex.trim());
  const tx = L.parseTx(raw);
  if (txidOf(tx) !== txid) throw new Error("the Bitcoin server sent a transaction that does not match this id");
  if (tx.ins.length > MAX_INPUTS) throw new Error(`this transaction has ${tx.ins.length} inputs; this page checks up to ${MAX_INPUTS}`);
  if (tx.ins.length === 1 && /^0+$/.test(L.hex(tx.ins[0].txid)) && tx.ins[0].vout === 0xffffffff) throw new Error("this is a coinbase transaction: it creates new coins and spends nothing");
  let status = null;
  try { status = JSON.parse(await get(net, `/tx/${txid}/status`)); } catch {}
  const prevs = [], cache = new Map();
  let inSum = 0n;
  for (const [i, inp] of tx.ins.entries()) {
    const pid = L.hex(inp.txid.slice().reverse());
    if (!cache.has(pid)) {
      const p = L.parseTx(L.unhex((await get(net, `/tx/${pid}/hex`)).trim()));
      if (txidOf(p) !== pid) throw new Error("a Bitcoin server sent an input's funding transaction that does not match its id");
      cache.set(pid, p);
    }
    const ptx = cache.get(pid);
    const out = ptx.outs[inp.vout];
    if (!out) throw new Error(`input ${i + 1} points at an output that does not exist`);
    prevs.push(out);
    inSum += out.value;
  }
  const outSum = tx.outs.reduce((n, o) => n + o.value, 0n);
  const hasWitness = tx.ins.some((x) => x.witness && x.witness.length);
  const vsize = hasWitness ? Math.ceil((L.serializeLegacy(tx).length * 3 + L.serializeWitness(tx).length) / 4) : raw.length;
  const inputs = tx.ins.map((inp, i) => {
    const spk = prevs[i].script, kind = spendKind(spk);
    let script = kind === "p2wsh" && inp.witness && inp.witness.length ? inp.witness[inp.witness.length - 1] : kind === "bare" ? spk : null;
    if (kind === "p2wsh" && script && L.hex(sha256(script)) !== L.hex(spk.subarray(2))) script = null;
    const fam = script ? match(script, kind) : null;
    const pattern = script && !fam ? looksLike(script) : null;
    let verdict = null;
    if (fam) {
      const ctx = { tx, index: i, amount: prevs[i].value, witness: inp.witness };
      const flags = kind === "p2wsh" ? S.CONSENSUS : S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT);
      try { const r = S.verifyScript(inp.scriptSig, spk, flags, ctx); verdict = r.ok ? { ok: true } : { ok: false, error: r.error }; }
      catch (e) { verdict = { ok: false, error: e.message }; }
    }
    return { i, kind, fam, pattern, verdict, amount: prevs[i].value, scriptSize: script ? script.length : null, items: inp.witness ? inp.witness.length : 0 };
  });
  return { txid, net, tx, status, inputs, fee: inSum - outSum, vsize, size: raw.length };
}

function render(r) {
  const pq = r.inputs.filter((x) => x.fam);
  const valid = pq.filter((x) => x.verdict && x.verdict.ok);
  const res = $("result");
  res.classList.remove("hidden", "safe", "risk");
  if (pq.length) res.classList.add(valid.length === pq.length ? "safe" : "risk");
  $("r-tag").textContent = `${NAMES[r.net].toUpperCase()} TRANSACTION`;
  $("r-title").textContent = pq.length ? (valid.length === pq.length ? `Quantum-resistant spend, checked: ${pq.length === 1 ? "1 input" : `${pq.length} inputs`} unlocked by a hash puzzle` : "A hash-puzzle input failed the script check") : "No hash-puzzle inputs in this transaction";
  $("r-say").textContent = pq.length ? "These coins were locked by a hash puzzle. Spending them took a hash search, which Shor's algorithm cannot shortcut; a key alone could not move them." : "Every input here was unlocked by a key or by a script this page does not recognise as a quantum-resistant design.";
  const facts = $("r-facts");
  facts.replaceChildren();
  const fact = (k, v) => { facts.append(el("dt", null, k), el("dd", null, v)); };
  fact("Transaction", r.txid);
  fact("Status", !r.status ? "unknown" : r.status.confirmed ? `confirmed in block ${Number(r.status.block_height).toLocaleString("en-US")}` : "waiting in the mempool");
  fact("Size", `${r.size.toLocaleString("en-US")} bytes, ${r.vsize.toLocaleString("en-US")} vB`);
  fact("Fee", `${btc(r.fee)} (${(Number(r.fee) / r.vsize).toFixed(1)} sat/vB)`);
  fact("Inputs and outputs", `${r.tx.ins.length} in, ${r.tx.outs.length} out`);
  const box = $("r-inputs");
  box.replaceChildren();
  for (const x of r.inputs) {
    const c = el("div", x.fam ? "inp pq" : "inp key");
    c.append(el("p", "k", `INPUT ${x.i + 1}  ${btc(x.amount)}`));
    if (x.fam) {
      c.append(el("h3", null, `${x.fam.name}, ${x.fam.level}`));
      c.append(el("p", null, `${x.fam.credit} The script matches this design's published template opcode by opcode; only the owner's commitments and co-signing key differ.`));
      c.append(el("p", null, `Script ${x.scriptSize.toLocaleString("en-US")} bytes${x.kind === "p2wsh" ? `, ${x.items} witness items` : ""}.`));
      c.append(el("span", `verdict ${x.verdict.ok ? "ok" : "bad"}`, x.verdict.ok ? "VALID under Bitcoin's script rules" : `INVALID: ${x.verdict.error}`));
    } else if (x.pattern) {
      c.append(el("h3", null, x.pattern));
      c.append(el("p", null, "It does not match a template this page knows, so its security level and whether it really needs a hash search are not checked here."));
    } else {
      c.append(el("h3", null, x.kind === "p2wpkh" || x.kind === "p2pkh" ? "Key spend" : x.kind === "p2tr" ? "Taproot spend" : "Other spend"));
      c.append(el("p", null, KEY_TEXT[x.kind] || KEY_TEXT.other));
    }
    box.append(c);
  }
  $("r-link").href = `${WEB[r.net]}/tx/${r.txid}`;
  history.replaceState(null, "", `?tx=${r.txid}&net=${r.net}`);
}

async function run(txid, net) {
  $("err").textContent = "";
  txid = txid.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txid)) { $("err").textContent = "A transaction id is 64 characters of 0-9 and a-f."; return; }
  $("go").disabled = true;
  $("go").textContent = "Checking...";
  try { render(await check(txid, net)); }
  catch (e) { $("err").textContent = e.message; $("result").classList.add("hidden"); }
  finally { $("go").disabled = false; $("go").textContent = "Check"; }
}

$("probe").addEventListener("submit", (e) => { e.preventDefault(); run($("txid").value, $("net").value); });
for (const b of document.querySelectorAll("[data-tx]")) b.addEventListener("click", () => { $("txid").value = b.dataset.tx; $("net").value = b.dataset.net; run(b.dataset.tx, b.dataset.net); });
$("r-copy").addEventListener("click", async () => { try { await navigator.clipboard.writeText(location.href); $("r-copy").textContent = "Copied"; setTimeout(() => { $("r-copy").textContent = "Copy link to this check"; }, 1500); } catch {} });
const q = new URLSearchParams(location.search);
if (q.get("tx")) { const n = has(APIS, q.get("net")) ? q.get("net") : "auto"; $("txid").value = q.get("tx"); $("net").value = n; run(q.get("tx"), n); }
