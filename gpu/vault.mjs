import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync, openSync, closeSync } from "node:fs";
import { join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import * as Q3 from "../web/lib/qv3.js";
import * as Q4 from "../web/lib/qv4.js";
import * as S from "../web/lib/script.js";
import { solveNativeV4 } from "./qv4run.mjs";
import { solveNative } from "./qv3run.mjs";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";
import { newMaster, toWords, fromWords } from "../web/lib/mnemonic.js";
import { NETWORKS, outputScript, dustFor, Slipstream } from "../web/lib/bitcoin.js";
import { testLevel } from "./jobs.mjs";

NETWORKS.regtest = { hrp: "bcrt", coin: 1, p2pkh: 0x6f, p2sh: 0xc4 };
const NETS = ["main", "signet", "regtest"];
const here = dirname(fileURLToPath(import.meta.url));
const V3_WITHDRAW_VBYTES = 1800;
const isV3 = (v) => v.scheme === "v3";
const isV4 = (v) => v.scheme === "v4";
const v4params = (v) => (v.cells ? (v.test ? Q4.CELL_TEST_LEVEL : Q4.CELL_LEVELS[v.level]) : v.test ? Q4.TEST_LEVEL : Q4.LEVELS[v.level]);
const v4vault = (v, k) => Q4.build(QV.vaultSeed(v.master, v.first + k), v4params(v));
const txHex = (v, tx) => (isV4(v) ? L.hex(L.serializeWitness(tx)) : QV.rawHex(tx));
const checkV4 = (b, tx, amount) => { const r = S.verifyScript(new Uint8Array(0), Q4.p2wsh(b), S.CONSENSUS | S.F.WITNESS_PUBKEYTYPE | S.F.NULLFAIL | S.F.STRICTENC | S.F.LOW_S | S.F.MINIMALDATA | S.F.CLEANSTACK, { tx, index: 0, amount, witness: tx.ins[0].witness }); if (!r.ok) fail(`a solved withdrawal fails Bitcoin's consensus or relay rules (${r.error}); do not fund this vault`); if (Q4.vbytes(tx) > Q4.WITHDRAW_VBYTES) fail("a solved withdrawal is larger than the size its fee was planned for"); };
async function broadcast(hexTx) {
  let last = "no response";
  for (const api of NETWORKS.main.api) {
    try {
      const r = await fetch(`${api}/tx`, { method: "POST", body: hexTx, redirect: "error", signal: AbortSignal.timeout(20000) });
      const text = (await r.text()).trim();
      if (r.ok && /^[0-9a-f]{64}$/.test(text)) return text;
      last = text.slice(0, 200);
    } catch (e) { last = e.message; }
  }
  fail(`the network refused the transaction: ${last}`);
}
const v3params = (v) => (v.test ? Q3.TEST_LEVEL : Q3.LEVELS[v.level]);
const v3vault = (v, k) => Q3.build(QV.vaultSeed(v.master, v.first + k), v3params(v));
const vaultScript = (v, k) => (isV4(v) ? Q4.p2wsh(v4vault(v, k)) : isV3(v) ? v3vault(v, k).script : QV.vault(v.master, v.first + k).script);
const withdrawVbytes = (v) => (isV4(v) ? Q4.WITHDRAW_VBYTES : isV3(v) ? V3_WITHDRAW_VBYTES : QV.WITHDRAW_VBYTES);
const SEQUENCE = 0xffffffff;

const [cmd, dir, ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf("--" + name); return i < 0 ? def : rest[i + 1]; };
const flags = (name) => rest.flatMap((x, i) => (x === "--" + name ? [rest[i + 1]] : []));
const has = (name) => rest.includes("--" + name);
const path = (...p) => join(dir, ...p);
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const writePrivate = (f, data) => { writeFileSync(f, data, { mode: 0o600 }); chmodSync(f, 0o600); };
const sats = (s, what) => { if (!/^\d{1,16}$/.test(String(s || "")) || BigInt(s) > QV.MAX_MONEY) throw new Error(`${what} must be a whole number of satoshis`); return BigInt(s); };
const fail = (m) => { throw new Error(m); };

function load() {
  if (!existsSync(path("vault.json"))) fail(`no vault in ${dir}; run: node gpu/vault.mjs new ${dir}`);
  const v = readJson(path("vault.json"));
  if (!NETS.includes(v.network)) fail("unknown network in vault.json");
  v.master = L.unhex(readFileSync(path("master.key"), "utf8").trim());
  return v;
}

function tranchePlan(v) {
  return QV.plan({ total: BigInt(v.plan.amount), tranches: v.plan.tranches, feeRate: v.plan.feeRate, hotScripts: v.plan.hot.map(L.unhex), withdrawVbytes: withdrawVbytes(v) });
}

function checkFundingScripts(v, tx, planned) {
  if (!tx.ins.length || tx.ins.some((x) => x.scriptSig && x.scriptSig.length)) fail("the funding transaction must spend only SegWit or Taproot inputs, so its txid cannot change after signing");
  planned.steps.forEach((s) => {
    const o = tx.outs[s.k];
    if (!o || o.value !== s.amount || L.hex(o.script) !== L.hex(vaultScript(v, s.k))) fail(`funding output ${s.k} does not pay vault ${v.first + s.k} exactly ${s.amount} sats`);
  });
  return QV.txid(tx);
}

function checkedFunding(v) {
  const tx = L.parseTx(L.unhex(v.plan.unsignedHex));
  const txid = checkFundingScripts(v, tx, tranchePlan(v));
  if (txid !== v.plan.txid) fail("vault.json does not match its own funding transaction");
  if (tx.ins.length !== v.plan.utxos.length || tx.ins.some((x, i) => L.hex(x.txid.slice().reverse()) !== v.plan.utxos[i].txid || x.vout !== v.plan.utxos[i].vout || x.sequence !== SEQUENCE)) fail("vault.json inputs do not match the funding transaction");
  const inTotal = v.plan.utxos.reduce((n, u) => n + BigInt(u.value), 0n);
  const outTotal = tx.outs.reduce((n, o) => n + o.value, 0n);
  if (inTotal - outTotal !== BigInt(v.plan.fundingFee)) fail("the funding fee in vault.json does not add up");
  return tx;
}

function witnessBytes(script) {
  if (script.length === 22 && script[0] === 0x00 && script[1] === 0x14) return 108;
  if (script.length === 34 && script[0] === 0x51 && script[1] === 0x20) return 66;
  fail("funding inputs must be P2WPKH (bc1q...) or Taproot (bc1p...) coins, so the txid is fixed before signing");
}

const u64 = (x) => { const o = new Uint8Array(8); let y = x; for (let i = 0; i < 8; i++) { o[i] = Number(y & 255n); y >>= 8n; } return o; };

function psbt(tx, utxos) {
  const kv = (k, val) => [L.varint(k.length), k, L.varint(val.length), val];
  const parts = [new TextEncoder().encode("psbt"), Uint8Array.of(0xff), ...kv(Uint8Array.of(0), L.serializeLegacy(tx)), Uint8Array.of(0)];
  for (const u of utxos) parts.push(...kv(Uint8Array.of(1), Uint8Array.from([...u64(u.value), ...L.varint(u.script.length), ...u.script])), Uint8Array.of(0));
  for (let i = 0; i < tx.outs.length; i++) parts.push(Uint8Array.of(0));
  return Buffer.concat(parts.map((p) => Buffer.from(p))).toString("base64");
}

function reader(b) {
  let p = 0;
  const take = (n) => { if (p + n > b.length) fail("truncated PSBT"); const o = b.subarray(p, p + n); p += n; return o; };
  const vi = () => { const f = take(1)[0]; if (f < 0xfd) return f; const n = f === 0xfd ? 2 : f === 0xfe ? 4 : 8; const x = take(n); let v = 0; for (let i = n - 1; i >= 0; i--) v = v * 256 + x[i]; return v; };
  const map = () => { const m = new Map(); for (;;) { const kl = vi(); if (!kl) return m; const k = L.hex(take(kl)); m.set(k, take(vi())); } };
  return { take, vi, map, at: () => p, len: b.length };
}

function parsePsbt(bytes) {
  const r = reader(bytes);
  if (L.hex(r.take(5)) !== "70736274ff") fail("not a PSBT");
  const g = r.map();
  if (!g.has("00")) fail("PSBT has no transaction");
  const tx = L.parseTx(g.get("00"));
  const ins = tx.ins.map(() => r.map());
  tx.outs.forEach(() => r.map());
  return { tx, ins };
}

function witnessStack(raw) {
  const r = reader(raw);
  const n = r.vi();
  const out = [];
  for (let i = 0; i < n; i++) out.push(r.take(r.vi()).slice());
  if (r.at() !== r.len) fail("bad witness in PSBT");
  return out;
}

function checkSigned(v, signed) {
  const want = checkedFunding(v);
  if (QV.txid(signed) !== v.plan.txid) fail(`this transaction has txid ${QV.txid(signed)}, not the planned ${v.plan.txid}; the withdrawals would not match it`);
  if (L.hex(L.serializeLegacy(signed)) !== L.hex(L.serializeLegacy(want))) fail("the signed transaction differs from the plan");
  signed.ins.forEach((x, i) => {
    const script = L.unhex(v.plan.utxos[i].script);
    const w = x.witness || [];
    if (script[0] === 0x00) {
      if (w.length !== 2 || w[1].length !== 33 || w[0][w[0].length - 1] !== 0x01) fail(`input ${i} is not signed with SIGHASH_ALL`);
    } else if (w.length !== 1 || !(w[0].length === 64 || (w[0].length === 65 && w[0][64] === 0x01))) fail(`input ${i} is not a Taproot key-path signature with SIGHASH_ALL`);
  });
}

function serializeWitnessTx(tx) {
  const legacy = L.serializeLegacy(tx);
  const parts = [legacy.subarray(0, 4), Uint8Array.of(0, 1), legacy.subarray(4, legacy.length - 4)];
  for (const x of tx.ins) { parts.push(L.varint(x.witness.length)); for (const item of x.witness) parts.push(L.varint(item.length), item); }
  parts.push(legacy.subarray(legacy.length - 4));
  return L.hex(Buffer.concat(parts.map((p) => Buffer.from(p))));
}

function readSignedFile(v, f) {
  const raw = readFileSync(f);
  const text = raw.toString("utf8").trim();
  let bytes;
  if (/^[0-9a-fA-F]+$/.test(text)) bytes = L.unhex(text.toLowerCase());
  else if (text.startsWith("cHNidP")) bytes = new Uint8Array(Buffer.from(text, "base64"));
  else bytes = new Uint8Array(raw);
  if (L.hex(bytes.subarray(0, 5)) !== "70736274ff") return { tx: L.parseTx(bytes), checkedAmounts: false };
  const { tx, ins } = parsePsbt(bytes);
  ins.forEach((m, i) => {
    const u = v.plan.utxos[i];
    const wu = m.get("01");
    if (!u || !wu) fail(`PSBT input ${i} has no coin amount`);
    const amount = wu.subarray(0, 8).reduceRight((n, x) => (n << 8n) | BigInt(x), 0n);
    if (amount !== BigInt(u.value) || L.hex(wu.subarray(9)) !== u.script) fail(`input ${i} really holds ${amount} sats, but the plan assumed ${u.value}; the difference would go to the miner. Plan again with the right amounts in a new directory`);
    if (!m.has("08")) fail(`PSBT input ${i} is not finalized; finalize it in your wallet first`);
    tx.ins[i].witness = witnessStack(m.get("08"));
  });
  return { tx, checkedAmounts: true };
}

async function checkPrevouts(v) {
  for (const u of v.plan.utxos) {
    let got = null;
    for (const api of NETWORKS.main.api) {
      try {
        const r = await fetch(`${api}/tx/${u.txid}`, { redirect: "error", signal: AbortSignal.timeout(15000) });
        if (r.ok) { got = await r.json(); break; }
      } catch {}
    }
    if (!got) fail(`could not look up coin ${u.txid}:${u.vout} to check its amount; try again later`);
    const o = got.vout && got.vout[u.vout];
    if (!o || BigInt(o.value) !== BigInt(u.value) || o.scriptpubkey !== u.script) fail(`coin ${u.txid}:${u.vout} does not hold the planned ${u.value} sats at the planned address`);
  }
}

async function askWords(prompt = "24 words: ") {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let data = "";
    for await (const chunk of stdin) { data += chunk; if (data.includes("\n")) break; }
    return data.split("\n")[0];
  }
  process.stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let s = "";
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === "\u0003") { stdin.setRawMode(false); process.stderr.write("\n"); process.exit(130); }
        if (c === "\r" || c === "\n") { stdin.removeListener("data", onData); stdin.setRawMode(false); stdin.pause(); process.stderr.write("\n"); resolve(s); return; }
        if (c === "\u007f" || c === "\b") s = s.slice(0, -1); else s += c;
      }
    };
    stdin.on("data", onData);
  });
}

function cmdNew() {
  if (existsSync(path("vault.json"))) fail(`${dir} already holds a vault; use a new directory`);
  const network = flag("network", "main");
  if (!NETS.includes(network)) fail("network must be main, signet or regtest");
  const test = has("test-level");
  if (test && network === "main") fail("--test-level vaults are for regtest and signet only");
  const scheme = flag("scheme", "v3");
  if (!["v1", "v3", "v4"].includes(scheme)) fail("scheme must be v3 (default), v4 or v1");
  const level = scheme === "v3" ? Number(flag("level", "132")) : scheme === "v4" ? Number(flag("level", "96")) : null;
  if (scheme === "v3" && !Q3.LEVELS[level]) fail("v3 level must be 124, 132 or 140");
  if (scheme === "v4" && !Q4.LEVELS[level]) fail("v4 level must be 88 or 96");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const master = newMaster();
  writePrivate(path("master.key"), L.hex(master) + "\n");
  const cells = scheme === "v4" && !has("uniform");
  writeFileSync(path("vault.json"), JSON.stringify({ format: "OPEQ Quantum vault session v1", scheme, level, network, test, ...(cells ? { cells: true } : {}), first: 0 }, null, 1));
  console.log("Write these 24 words on paper. They open your withdrawals. Anyone with them can solve their own spend and take the coins.\n");
  console.log(toWords(master).map((w, i) => `${String(i + 1).padStart(2)}. ${w}`).join("\n"));
  console.log(`\nvault session created in ${dir} (${scheme}${level && !test ? `, ${level} bits` : ""}${cells ? ", each secret in its own cell" : ""}, ${network}${test ? ", TEST LEVEL: never fund with real coins" : ""})`);
  console.log("You will be asked for these words again before the vault is funded.");
}

function cmdPlan() {
  const v = load();
  if (v.plan) fail("this vault already has a plan; a vault must never be planned or solved twice");
  const amount = sats(flag("amount"), "--amount");
  const tranches = Number(flag("tranches", "1"));
  const feeRate = Number(flag("withdraw-fee-rate"));
  const fundRate = Number(flag("fund-fee-rate"));
  if (!Number.isFinite(fundRate) || fundRate < 1 || fundRate > 500) fail("--fund-fee-rate must be 1 to 500 sat/vB");
  const hotAddrs = String(flag("hot", "")).split(",").map((a) => a.trim()).filter(Boolean);
  const hot = hotAddrs.map((a) => outputScript(a, v.network));
  const planned = QV.plan({ total: amount, tranches, feeRate, hotScripts: hot, withdrawVbytes: withdrawVbytes(v) });
  const utxos = flags("utxo").map((s) => {
    const m = /^([0-9a-f]{64}):(\d{1,10}):(\d{1,16}):(\S+)$/.exec(s || "");
    if (!m || Number(m[2]) > 0xffffffff) fail("--utxo must be txid:vout:sats:address");
    const script = outputScript(m[4], v.network);
    witnessBytes(script);
    return { txid: m[1], vout: Number(m[2]), value: sats(m[3], "coin amount"), script };
  });
  if (!utxos.length) fail("pass at least one --utxo txid:vout:sats:address");
  if (new Set(utxos.map((u) => `${u.txid}:${u.vout}`)).size !== utxos.length) fail("the same coin is listed twice");
  const change = outputScript(flag("change"), v.network);
  const outs = planned.steps.map((st) => ({ value: st.amount, script: vaultScript(v, st.k) }));
  if (outs.some((o) => L.hex(o.script) === L.hex(change)) || hot.some((h) => L.hex(h) === L.hex(change))) fail("the change address must differ from the hot addresses");
  const ins = utxos.map((u) => ({ txid: L.unhex(u.txid).reverse(), vout: u.vout, scriptSig: new Uint8Array(0), sequence: SEQUENCE }));
  const inTotal = utxos.reduce((n, u) => n + u.value, 0n);
  const vbytes = (o) => Math.ceil((L.serializeLegacy({ version: 2, locktime: 0, ins, outs: o }).length * 4 + 2 + utxos.reduce((n, u) => n + witnessBytes(u.script), 0)) / 4);
  const feeFor = (o) => BigInt(Math.ceil(vbytes(o) * fundRate));
  let tx = { version: 2, locktime: 0, ins, outs: [...outs, { value: 0n, script: change }] };
  let fee = feeFor(tx.outs);
  let left = inTotal - amount - fee;
  if (left < dustFor(change)) {
    tx = { ...tx, outs };
    fee = inTotal - amount;
    if (fee < feeFor(outs)) fail(`the coins hold ${inTotal} sats; the vaults need ${amount} plus about ${feeFor(outs)} in fees`);
    left = 0n;
  } else tx.outs[tx.outs.length - 1].value = left;
  checkFundingScripts(v, tx, planned);
  const txid = QV.txid(tx);
  v.plan = { amount: String(amount), tranches, feeRate, fundRate, hot: hot.map(L.hex), utxos: utxos.map((u) => ({ txid: u.txid, vout: u.vout, value: String(u.value), script: L.hex(u.script) })), unsignedHex: L.hex(L.serializeLegacy(tx)), txid, fundingFee: String(fee), vbytes: vbytes(tx.outs), change: String(left) };
  const master = v.master;
  delete v.master;
  writeFileSync(path("vault.json"), JSON.stringify(v, null, 1));
  writeFileSync(path("funding.psbt"), psbt(tx, utxos) + "\n");
  planned.steps.forEach((s) => {
    mkdirSync(path(`tranche-${s.k}`), { recursive: true, mode: 0o700 });
    chmodSync(path(`tranche-${s.k}`), 0o700);
    if (!isV3(v) && !isV4(v)) writePrivate(path(`tranche-${s.k}`, "setup.json"), JSON.stringify({ seed: L.hex(QV.vaultSeed(master, v.first + s.k)), index: v.first + s.k, vout: s.k, amount: String(s.amount), feeRate, hot: L.hex(s.hot), test: v.test, fundingUnsignedHex: v.plan.unsignedHex }, null, 1));
  });
  console.log(`funding txid ${txid} (fixed before signing), about ${v.plan.vbytes} vB, fee ${fee} sats, change ${left} sats`);
  planned.steps.forEach((s) => console.log(`tranche ${s.k + 1}: vault output ${s.k} holds ${s.amount} sats, withdrawal pays ${s.slice} to ${hotAddrs[s.k]}, fee ${s.fee}`));
  console.log(`\nunsigned PSBT: ${path("funding.psbt")}. Sign and finalize it in your own wallet, save the signed PSBT, and DO NOT broadcast it.`);
  console.log("Do not bump its fee (RBF) either: a new txid would make every solved withdrawal useless.");
  if (isV3(v) || isV4(v)) console.log(`solve every tranche on this machine: node gpu/vault.mjs solve ${dir}`);
  else console.log(`solve each tranche: ${v.test ? "QSB_TEST_LEVEL=1 " : ""}node gpu/solve.mjs init ${path("tranche-0")} ${path("tranche-0", "setup.json")}, then connect and tick${v.test ? `, or on the CPU: node gpu/vault.mjs solve-test ${dir}` : ""}`);
}

function cmdSigned() {
  const v = load();
  if (!v.plan) fail("plan the vault first");
  if (!rest[0] || !existsSync(rest[0])) fail("pass the file with the signed PSBT (or the finalized transaction hex)");
  const { tx, checkedAmounts } = readSignedFile(v, rest[0]);
  checkSigned(v, tx);
  writeFileSync(path("funding-signed.hex"), serializeWitnessTx(tx) + "\n");
  console.log(`signed funding transaction matches the plan: ${v.plan.txid}`);
  console.log(checkedAmounts ? "coin amounts confirmed by the signed PSBT" : "raw hex: coin amounts will be checked against the blockchain before a mainnet broadcast");
}

function solvedChain(v) {
  const funding = checkedFunding(v);
  const planned = tranchePlan(v);
  const accept = v.test ? (sig) => sig.length === 20 : undefined;
  return planned.steps.map((step) => {
    const f = path(`tranche-${step.k}`, "withdrawal.hex");
    if (!existsSync(f)) fail(`tranche ${step.k + 1} is not solved yet (${f} missing)`);
    const tx = L.parseTx(L.unhex(readFileSync(f, "utf8").trim()));
    if (isV4(v)) {
      const ok = tx.version === 2 && tx.ins.length === 1 && L.hex(tx.ins[0].txid.slice().reverse()) === v.plan.txid && tx.ins[0].vout === step.k && tx.outs.length === 1 && tx.outs[0].value === step.slice && L.hex(tx.outs[0].script) === L.hex(step.hot);
      if (!ok) fail(`tranche ${step.k + 1}: the withdrawal does not spend vault output ${step.k} to the planned hot address and amount`);
      if (Q4.vbytes(tx) > Q4.WITHDRAW_VBYTES) fail(`tranche ${step.k + 1}: the withdrawal is larger than the size its fee was planned for`);
      checkV4(v4vault(v, step.k), tx, step.amount);
      return { tx, txid: QV.txid(tx), hex: txHex(v, tx), step, fundingTxid: v.plan.txid, index: v.first + step.k };
    }
    if (isV3(v)) {
      const ok = tx.version === 2 && tx.ins.length === 1 && L.hex(tx.ins[0].txid.slice().reverse()) === v.plan.txid && tx.ins[0].vout === step.k && tx.outs.length === 1 && tx.outs[0].value === step.slice && L.hex(tx.outs[0].script) === L.hex(step.hot);
      if (!ok) fail(`tranche ${step.k + 1}: the withdrawal does not spend vault output ${step.k} to the planned hot address and amount`);
      if (L.serializeLegacy(tx).length > V3_WITHDRAW_VBYTES) fail(`tranche ${step.k + 1}: the withdrawal is larger than the size its fee was planned for`);
      QV.checkWithdrawal(tx, funding.outs[step.k].script);
      return { tx, txid: QV.txid(tx), step, fundingTxid: v.plan.txid, index: v.first + step.k };
    }
    const tpl = QV.template({ txid: v.plan.txid, vout: step.k }, step);
    const strip = (t) => L.hex(L.serializeLegacy({ ...t, ins: t.ins.map((x) => ({ ...x, scriptSig: new Uint8Array(0) })), outs: t.outs.map((o, i) => (i === 1 ? { ...o, script: o.script.slice(0, 2) } : o)) }));
    if (tx.outs.length !== 2 || tx.outs[1].script.length !== 10 || strip(tx) !== strip(tpl)) fail(`tranche ${step.k + 1}: the withdrawal does not spend vault output ${step.k} to the planned hot address and amount`);
    QV.checkWithdrawal(tx, funding.outs[step.k].script, accept);
    return { tx, txid: QV.txid(tx), step, fundingTxid: v.plan.txid, index: v.first + step.k };
  });
}

async function cmdSolve() {
  const v = load();
  if (!isV3(v) && !isV4(v)) fail("this is a v1 vault: solve it with gpu/solve.mjs");
  if (!v.plan) fail("plan the vault first");
  const funding = checkedFunding(v);
  const planned = tranchePlan(v);
  const bin = path("qv3solve");
  if (!existsSync(bin)) execFileSync("gcc", ["-O3", "-march=native", "-pthread", "-o", bin, join(here, "qv3solve.c")]);
  const threads = Number(flag("threads", String(Math.min(64, cpus().length))));
  for (const step of planned.steps) {
    const td = path(`tranche-${step.k}`);
    if (existsSync(join(td, "withdrawal.hex"))) { console.log(`tranche ${step.k + 1}: already solved`); continue; }
    try { closeSync(openSync(join(td, "session.lock"), "wx", 0o600)); } catch { fail(`tranche ${step.k + 1} was started before (${join(td, "session.lock")}). A vault is solved once; delete the lock only if no withdrawal from it was ever shared or broadcast`); }
    const tpl = { version: 2, locktime: 0, ins: [{ txid: L.unhex(v.plan.txid).reverse(), vout: step.k, scriptSig: new Uint8Array(0), sequence: 0, witness: [] }], outs: [{ value: step.slice, script: step.hot }] };
    const t0 = Date.now();
    const log = (m) => console.error(`tranche ${step.k + 1}: ${m}`);
    let tx;
    if (isV4(v)) {
      const b = v4vault(v, step.k);
      tx = Q4.witness(b, solveNativeV4(b, tpl, step.amount, { bin, threads, log }));
      checkV4(b, tx, step.amount);
    } else {
      const b = v3vault(v, step.k);
      tx = Q3.witness(b, solveNative(b, tpl, { bin, threads, log }));
      QV.checkWithdrawal(tx, funding.outs[step.k].script);
    }
    writePrivate(join(td, "withdrawal.hex"), txHex(v, tx) + "\n");
    console.log(`tranche ${step.k + 1}: solved in ${((Date.now() - t0) / 1000).toFixed(0)} s and checked against the full consensus rules`);
  }
}

async function cmdSolveTest() {
  const v = load();
  if (isV3(v) || isV4(v)) fail("v3 and v4 vaults are solved with: node gpu/vault.mjs solve <dir>");
  if (!v.test) fail("solve-test is only for --test-level vaults");
  const planned = tranchePlan(v);
  for (const s of planned.steps) if (existsSync(path(`tranche-${s.k}`, "withdrawal.hex")) || existsSync(path(`tranche-${s.k}`, "session.lock"))) fail(`tranche ${s.k + 1} is already solved or being solved; never solve a vault twice`);
  const out = QV.withdrawals(v.master, v.first, checkedFunding(v), planned, { pred: testLevel, tries: 5_000_000, testAccept: (sig) => sig.length === 20 });
  out.forEach((c) => writeFileSync(path(`tranche-${c.step.k}`, "withdrawal.hex"), QV.rawHex(c.tx) + "\n"));
  console.log(`${out.length} tranche(s) solved at test level`);
}

async function cmdSeal() {
  const v = load();
  if (!v.plan) fail("plan the vault first");
  if (existsSync(path("withdrawals.kit.json"))) fail("this vault is already sealed; a second kit is never made");
  const chain = solvedChain(v);
  const meta = { network: v.network, test: v.test, scheme: v.scheme || "v1" };
  const sealed = await QV.sealWithdrawals(v.master, chain, meta);
  const back = await QV.openWithdrawals(v.master, sealed);
  if (back.withdrawals.length !== chain.length || back.withdrawals.some((w, i) => w.hex !== txHex(v, chain[i].tx))) fail("the sealed file did not open back to the same withdrawals");
  writeFileSync(path("withdrawals.kit.json"), JSON.stringify({ ...sealed, network: v.network, test: v.test }, null, 1));
  chain.forEach((c) => console.log(`tranche ${c.step.k + 1}: withdrawal ${c.txid} checked against ${v.test && !isV3(v) && !isV4(v) ? "the script rules at test level" : "the full consensus rules"}`));
  console.log(`\nsealed: ${path("withdrawals.kit.json")}. Keep copies of it; it opens only with your 24 words.`);
}

async function cmdFund() {
  const v = load();
  if (!v.plan) fail("plan the vault first");
  if (!existsSync(path("withdrawals.kit.json"))) fail("seal the withdrawals first; never fund a vault before every withdrawal is solved and checked");
  const chain = solvedChain(v);
  const back = await QV.openWithdrawals(v.master, readJson(path("withdrawals.kit.json")));
  if (back.fundingTxid !== v.plan.txid || back.first !== v.first || back.withdrawals.length !== chain.length || back.withdrawals.some((w, i) => w.hex !== txHex(v, chain[i].tx) || w.txid !== chain[i].txid)) fail("the sealed kit does not hold exactly the withdrawals that were just checked");
  if (!back.meta || back.meta.network !== v.network || back.meta.test !== v.test) fail("the sealed kit was made for another network or level");
  if (!existsSync(path("funding-signed.hex"))) fail("import the signed funding transaction first: node gpu/vault.mjs signed <dir> <file>");
  const hexTx = readFileSync(path("funding-signed.hex"), "utf8").trim();
  checkSigned(v, L.parseTx(L.unhex(hexTx)));
  const typed = fromWords(await askWords("Type your 24 words to prove they are written down correctly: "));
  if (L.hex(typed) !== L.hex(v.master)) fail("those words do not match this vault. Do not fund it until you have the right words written down");
  if (v.test && !isV3(v) && !isV4(v)) fail("words confirmed. Test-level withdrawals cannot be mined, so this vault stops here");
  if (v.network === "main") await checkPrevouts(v);
  if (v.network !== "main" || !has("submit")) {
    console.log(hexTx);
    if (isV4(v)) console.log(`\nfunding ${v.plan.txid} is ready. It is a standard transaction: broadcast it from any node or wallet${v.network === "main" ? ", or rerun with --submit" : ""}.`);
    else console.log(`\nfunding ${v.plan.txid} is ready. It is non-standard, so send it to a miner directly${v.network === "main" ? ": rerun with --submit to send it to MARA Slipstream" : ""}.`);
    return;
  }
  if (isV4(v)) { await broadcast(hexTx); console.log(`funding ${v.plan.txid} broadcast to the network`); return; }
  await new Slipstream().submit(hexTx, v.plan.txid);
  console.log(`funding ${v.plan.txid} sent to MARA Slipstream`);
}

async function cmdWithdraw() {
  const kit = readJson(dir);
  const k = Number(rest[0]);
  const back = await QV.openWithdrawals(fromWords(await askWords()), kit);
  const w = back.withdrawals[k - 1];
  if (!Number.isInteger(k) || !w) fail(`tranche must be 1 to ${back.withdrawals.length}`);
  const meta = back.meta || {};
  if (has("submit")) {
    if (meta.network !== "main" || meta.test !== false) fail("only a sealed mainnet kit can be submitted");
    if (meta.scheme === "v4") { await broadcast(w.hex); console.log(`withdrawal ${k} (${w.txid}) broadcast to the network`); return; }
    await new Slipstream().submit(w.hex, w.txid);
    console.log(`withdrawal ${k} (${w.txid}) sent to MARA Slipstream`);
    return;
  }
  console.log(w.hex);
  if (meta.scheme === "v4") console.log(`\nwithdrawal ${k}: ${w.txid}, pays ${w.slice} sats on ${meta.network}. A standard transaction: broadcast it from any node or wallet${meta.network === "main" ? " (or rerun with --submit)" : ""}. If its fixed fee is too low, add a child transaction from the hot output (CPFP).`);
  else console.log(`\nwithdrawal ${k}: ${w.txid}, pays ${w.slice} sats on ${meta.network || "an unknown network"}. Non-standard: send it to a miner directly${meta.network === "main" ? " (rerun with --submit for MARA Slipstream)" : ""}.`);
}

const usage = `usage:
  node gpu/vault.mjs new <dir> [--network main|signet|regtest] [--scheme v3|v4|v1] [--level 124|132|140 for v3, 88|96 for v4] [--test-level] [--uniform: a v4 vault without cells, as before 1.24]
  node gpu/vault.mjs plan <dir> --amount <sats> --tranches <n> --withdraw-fee-rate <sat/vB> --fund-fee-rate <sat/vB> --hot <addr,...> --change <addr> --utxo <txid:vout:sats:addr> [--utxo ...]
  node gpu/vault.mjs signed <dir> <signed PSBT file>
  node gpu/vault.mjs solve <dir> [--threads n]
  node gpu/vault.mjs solve-test <dir>
  node gpu/vault.mjs seal <dir>
  node gpu/vault.mjs fund <dir> [--submit]
  node gpu/vault.mjs withdraw <withdrawals.kit.json> <tranche> [--submit]`;
const run = { new: cmdNew, plan: cmdPlan, signed: cmdSigned, solve: cmdSolve, "solve-test": cmdSolveTest, seal: cmdSeal, fund: cmdFund, withdraw: cmdWithdraw }[cmd];
if (!run || !dir) { console.log(usage); process.exit(2); }
try { await run(); } catch (e) { console.error(e.message); process.exit(1); }
