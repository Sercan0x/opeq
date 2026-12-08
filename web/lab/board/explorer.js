import * as L from "../../lib/legacy.js";
import * as S from "../../lib/script.js";
import { levelBits } from "../../lib/qv4.js";
import { securityBits } from "../../lib/qv3.js";

const $ = (id) => document.getElementById(id);
const APIS = { main: ["https://mempool.space/api", "https://blockstream.info/api"], signet: ["https://mempool.space/signet/api", "https://blockstream.info/signet/api"] };
const WEB = { main: "https://mempool.space", signet: "https://mempool.space/signet" };
const NAMES = { main: "Bitcoin", signet: "Signet" };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btc = (sats) => `${(Number(sats) / 1e8).toFixed(8).replace(/0+$/, "").replace(/\.$/, "")} BTC`;

async function get(net, path) {
  let last = null;
  for (const base of APIS[net]) {
    try {
      const r = await fetch(base + path, { redirect: "error", signal: AbortSignal.timeout(15000) });
      if (r.status === 404 || r.status === 400) { last = Object.assign(new Error("not found"), { missing: true }); continue; }
      if (!r.ok) { last = new Error(`the Bitcoin server answered ${r.status}`); continue; }
      const t = await r.text();
      if (t.length > 4_000_000) throw new Error("the answer is too large");
      return t;
    } catch (e) { last = e.missing ? e : new Error("could not reach the Bitcoin servers"); }
  }
  throw last;
}

const num = (o) => (o.op >= 0x51 && o.op <= 0x60 ? o.op - 0x50 : o.data && o.data.length === 1 ? o.data[0] : null);

function analyse(script) {
  const { ops, bad } = L.scriptOps(script);
  if (bad) return { family: null };
  const count = (op) => ops.filter((o) => o.op === op).length;
  const seps = count(0xab), ripemd = count(0xa6), sizeRules = [];
  for (let i = 0; i + 2 < ops.length; i++) if (ops[i].op === 0x82 && ops[i + 2].op === 0x88) { const n = num(ops[i + 1]); if (n !== null) sizeRules.push(n); }
  const push20 = ops.filter((o) => o.data && o.data.length === 20).length;
  return { ops, seps, ripemd, sizeRules, push20, size: script.length };
}

function classify(kind, a) {
  if (!a || !a.ops) return null;
  if (kind === "p2wsh" && a.seps >= 8 && a.push20 >= 40 && a.sizeRules.length >= 9) {
    const D = a.sizeRules.slice(0, 9);
    return { name: "PQSB SegWit with pins", credit: "Espresso Systems' design. OPEQ's Standard and Strong vaults use it.", bits: levelBits({ D, pins: 4 }) };
  }
  if (kind === "bare" && a.ripemd > 0 && a.seps > 0) return { name: "QSB family", credit: "StarkWare's QSB design, also the base of Fireblocks' PQB.", bits: null };
  if (kind === "bare" && a.seps > 0 && a.sizeRules.length >= 4) {
    const D = a.sizeRules.slice(0, 4);
    return { name: "PQSB Legacy", credit: "Espresso Systems' design. OPEQ's Maximum vaults use it.", bits: securityBits({ D }) };
  }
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
  let net = null, hex = null;
  for (const n of nets) {
    try { hex = await get(n, `/tx/${txid}/hex`); net = n; break; } catch (e) { if (!e.missing) throw e; }
  }
  if (!hex) throw new Error(`no transaction with this id on ${nets.map((n) => NAMES[n]).join(" or ")}`);
  const raw = L.unhex(hex.trim());
  const tx = L.parseTx(raw);
  let status = null;
  try { status = JSON.parse(await get(net, `/tx/${txid}/status`)); } catch {}
  const prevs = [];
  let inSum = 0n;
  for (const [i, inp] of tx.ins.entries()) {
    const pid = L.hex(inp.txid.slice().reverse());
    const ptx = L.parseTx(L.unhex((await get(net, `/tx/${pid}/hex`)).trim()));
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
    const script = kind === "p2wsh" ? inp.witness[inp.witness.length - 1] : kind === "bare" ? spk : null;
    const fam = script ? classify(kind, analyse(script)) : null;
    let verdict = null;
    if (fam) {
      const ctx = { tx, index: i, amount: prevs[i].value, witness: inp.witness };
      const flags = kind === "p2wsh" ? S.CONSENSUS : S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT);
      try { const r = S.verifyScript(inp.scriptSig, spk, flags, ctx); verdict = r.ok ? { ok: true } : { ok: false, error: r.error }; }
      catch (e) { verdict = { ok: false, error: e.message }; }
    }
    return { i, kind, fam, verdict, amount: prevs[i].value, scriptSize: script ? script.length : null, items: inp.witness ? inp.witness.length : 0 };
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
  $("r-say").textContent = pq.length ? "These coins were not held by a key. Spending them took a hash search, which a quantum computer cannot shortcut with Shor's algorithm." : "Every input here was unlocked by a key or by a script this page does not recognise as a quantum-resistant design.";
  const facts = $("r-facts");
  facts.replaceChildren();
  const fact = (k, v) => { facts.append(el("dt", null, k), el("dd", null, v)); };
  fact("Transaction", r.txid);
  fact("Status", r.status && r.status.confirmed ? `confirmed in block ${Number(r.status.block_height).toLocaleString("en-US")}` : "waiting in the mempool");
  fact("Size", `${r.size.toLocaleString("en-US")} bytes, ${r.vsize.toLocaleString("en-US")} vB`);
  fact("Fee", `${btc(r.fee)} (${(Number(r.fee) / r.vsize).toFixed(1)} sat/vB)`);
  fact("Inputs and outputs", `${r.tx.ins.length} in, ${r.tx.outs.length} out`);
  const box = $("r-inputs");
  box.replaceChildren();
  for (const x of r.inputs) {
    const c = el("div", x.fam ? "inp pq" : "inp key");
    c.append(el("p", "k", `INPUT ${x.i + 1}  ${btc(x.amount)}`));
    if (x.fam) {
      c.append(el("h3", null, x.fam.bits ? `${x.fam.name}, about ${Math.floor(x.fam.bits)}-bit` : x.fam.name));
      c.append(el("p", null, x.fam.credit));
      c.append(el("p", null, `Script ${x.scriptSize.toLocaleString("en-US")} bytes${x.kind === "p2wsh" ? `, ${x.items} witness items` : ""}.`));
      c.append(el("span", `verdict ${x.verdict.ok ? "ok" : "bad"}`, x.verdict.ok ? "VALID under Bitcoin's script rules" : `INVALID: ${x.verdict.error}`));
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
if (q.get("tx")) { $("txid").value = q.get("tx"); if (APIS[q.get("net")]) $("net").value = q.get("net"); run(q.get("tx"), APIS[q.get("net")] ? q.get("net") : "auto"); }
