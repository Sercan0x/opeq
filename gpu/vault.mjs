import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";
import { newMaster, toWords, fromWords } from "../web/lib/mnemonic.js";
import { NETWORKS, outputScript, dustFor, Slipstream } from "../web/lib/bitcoin.js";
import { testLevel } from "./jobs.mjs";

NETWORKS.regtest = { hrp: "bcrt", coin: 1, p2pkh: 0x6f, p2sh: 0xc4 };

const [cmd, dir, ...rest] = process.argv.slice(2);
const flag = (name, def) => { const i = rest.indexOf("--" + name); return i < 0 ? def : rest[i + 1]; };
const flags = (name) => rest.flatMap((x, i) => (x === "--" + name ? [rest[i + 1]] : []));
const has = (name) => rest.includes("--" + name);
const path = (...p) => join(dir, ...p);
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const writePrivate = (f, data) => { writeFileSync(f, data, { mode: 0o600 }); chmodSync(f, 0o600); };
const sats = (s, what) => { if (!/^\d+$/.test(String(s || ""))) throw new Error(`${what} must be a whole number of satoshis`); return BigInt(s); };
const die = (m) => { console.error(m); process.exit(1); };

function load() {
  if (!existsSync(path("vault.json"))) die(`no vault in ${dir}; run: node gpu/vault.mjs new ${dir}`);
  const v = readJson(path("vault.json"));
  v.master = L.unhex(readFileSync(path("master.key"), "utf8").trim());
  return v;
}

function tranchePlan(v) {
  return QV.plan({ total: BigInt(v.plan.amount), tranches: v.plan.tranches, feeRate: v.plan.feeRate, hotScripts: v.plan.hot.map(L.unhex) });
}

function unsignedTx(v) { return L.parseTx(L.unhex(v.plan.unsignedHex)); }

function witnessBytes(script) {
  if (script.length === 22 && script[0] === 0x00) return 108;
  if (script.length === 34 && script[0] === 0x51) return 66;
  throw new Error("funding inputs must be P2WPKH (bc1q...) or Taproot (bc1p...) coins, so the txid is fixed before signing");
}

function psbt(tx, utxos) {
  const kv = (k, val) => [L.varint(k.length), k, L.varint(val.length), val];
  const u64 = (x) => { const o = new Uint8Array(8); let y = x; for (let i = 0; i < 8; i++) { o[i] = Number(y & 255n); y >>= 8n; } return o; };
  const parts = [new TextEncoder().encode("psbt"), Uint8Array.of(0xff), ...kv(Uint8Array.of(0), L.serializeLegacy(tx)), Uint8Array.of(0)];
  for (const u of utxos) parts.push(...kv(Uint8Array.of(1), Uint8Array.from([...u64(u.value), ...L.varint(u.script.length), ...u.script])), Uint8Array.of(0));
  for (let i = 0; i < tx.outs.length; i++) parts.push(Uint8Array.of(0));
  return Buffer.concat(parts.map((p) => Buffer.from(p))).toString("base64");
}

function cmdNew() {
  if (existsSync(path("vault.json"))) die(`${dir} already holds a vault; use a new directory`);
  const network = flag("network", "main");
  if (!NETWORKS[network]) die("network must be main, signet or regtest");
  const test = has("test-level");
  if (test && network === "main") die("--test-level vaults are for regtest and signet only");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const master = newMaster();
  writePrivate(path("master.key"), L.hex(master) + "\n");
  writeFileSync(path("vault.json"), JSON.stringify({ format: "OPEQ Quantum vault session v1", network, test, first: 0 }, null, 1));
  console.log("Write these 24 words on paper. They open your withdrawals. Anyone with them and a GPU budget can take the coins.\n");
  console.log(toWords(master).map((w, i) => `${String(i + 1).padStart(2)}. ${w}`).join("\n"));
  console.log(`\nvault session created in ${dir} (${network}${test ? ", TEST LEVEL: never fund with real coins" : ""})`);
}

function cmdPlan() {
  const v = load();
  if (v.plan) die("this vault already has a plan; a vault must never be planned or solved twice");
  const amount = sats(flag("amount"), "--amount");
  const tranches = Number(flag("tranches", "1"));
  const feeRate = Number(flag("withdraw-fee-rate"));
  const fundRate = Number(flag("fund-fee-rate"));
  if (!Number.isFinite(fundRate) || fundRate < 1 || fundRate > 500) die("--fund-fee-rate must be 1 to 500 sat/vB");
  const hot = String(flag("hot", "")).split(",").filter(Boolean).map((a) => outputScript(a, v.network));
  const planned = QV.plan({ total: amount, tranches, feeRate, hotScripts: hot });
  const utxos = flags("utxo").map((s) => {
    const m = /^([0-9a-f]{64}):(\d+):(\d+):(\S+)$/.exec(s || "");
    if (!m) die("--utxo must be txid:vout:sats:address");
    const script = outputScript(m[4], v.network);
    witnessBytes(script);
    return { txid: m[1], vout: Number(m[2]), value: BigInt(m[3]), script };
  });
  if (!utxos.length) die("pass at least one --utxo txid:vout:sats:address");
  if (new Set(utxos.map((u) => `${u.txid}:${u.vout}`)).size !== utxos.length) die("the same coin is listed twice");
  const change = outputScript(flag("change"), v.network);
  const outs = QV.fundingOutputs(v.master, v.first, planned);
  const ins = utxos.map((u) => ({ txid: L.unhex(u.txid).reverse(), vout: u.vout, scriptSig: new Uint8Array(0), sequence: 0xfffffffd }));
  const inTotal = utxos.reduce((n, u) => n + u.value, 0n);
  const vbytes = (o) => Math.ceil((L.serializeLegacy({ version: 2, locktime: 0, ins, outs: o }).length * 4 + 2 + utxos.reduce((n, u) => n + witnessBytes(u.script), 0)) / 4);
  let tx = { version: 2, locktime: 0, ins, outs: [...outs, { value: 0n, script: change }] };
  let fee = BigInt(Math.ceil(vbytes(tx.outs) * fundRate));
  let left = inTotal - amount - fee;
  if (left < dustFor(change)) {
    tx = { ...tx, outs };
    fee = inTotal - amount;
    const need = BigInt(Math.ceil(vbytes(outs) * fundRate));
    if (fee < need) die(`the coins hold ${inTotal} sats; the vaults need ${amount} plus about ${need} in fees`);
    if (fee > need * 2n + 20000n) die(`with no change output the fee would be ${fee} sats; pass coins closer to the amount`);
    left = 0n;
  } else tx.outs[tx.outs.length - 1].value = left;
  QV.checkFunding(v.master, v.first, tx, planned);
  const txid = QV.txid(tx);
  v.plan = { amount: String(amount), tranches, feeRate, fundRate, hot: hot.map(L.hex), unsignedHex: L.hex(L.serializeLegacy(tx)), txid, fundingFee: String(fee), vbytes: vbytes(tx.outs), change: String(left) };
  delete v.master;
  writeFileSync(path("vault.json"), JSON.stringify(v, null, 1));
  writeFileSync(path("funding.psbt"), psbt(tx, utxos) + "\n");
  const master = readFileSync(path("master.key"), "utf8").trim();
  planned.steps.forEach((s) => {
    mkdirSync(path(`tranche-${s.k}`), { recursive: true, mode: 0o700 });
    writePrivate(path(`tranche-${s.k}`, "setup.json"), JSON.stringify({ master, index: v.first + s.k, vout: s.k, amount: String(s.amount), feeRate, hot: L.hex(s.hot), fundingUnsignedHex: v.plan.unsignedHex }, null, 1));
  });
  console.log(`funding txid ${txid} (fixed before signing), about ${v.plan.vbytes} vB, fee ${fee} sats, change ${left} sats`);
  planned.steps.forEach((s) => console.log(`tranche ${s.k + 1}: vault output ${s.k} holds ${s.amount} sats, withdrawal pays ${s.slice} to ${flag("hot").split(",")[s.k]}, fee ${s.fee}`));
  console.log(`\nunsigned PSBT: ${path("funding.psbt")}. Sign it in your own wallet but DO NOT broadcast it.`);
  console.log(`solve each tranche: node gpu/solve.mjs init ${path("tranche-0")} ${path("tranche-0", "setup.json")}, then connect and tick${v.test ? `, or for this test vault: node gpu/vault.mjs solve-test ${dir}` : ""}`);
}

function cmdSigned() {
  const v = load();
  if (!v.plan) die("plan the vault first");
  const signed = L.parseTx(L.unhex(String(rest[0] || "").trim().toLowerCase()));
  const want = unsignedTx(v);
  if (QV.txid(signed) !== v.plan.txid) die(`this transaction has txid ${QV.txid(signed)}, not the planned ${v.plan.txid}; the withdrawals would not match it`);
  if (L.hex(L.serializeLegacy(signed)) !== L.hex(L.serializeLegacy(want))) die("the signed transaction differs from the plan");
  if (signed.ins.some((x) => !x.witness || !x.witness.length)) die("some inputs are not signed yet");
  writeFileSync(path("funding-signed.hex"), String(rest[0]).trim().toLowerCase() + "\n");
  console.log(`signed funding transaction matches the plan: ${v.plan.txid}`);
}

function solvedChain(v) {
  const planned = tranchePlan(v);
  const accept = v.test ? (sig) => sig.length === 20 : undefined;
  return planned.steps.map((step) => {
    const f = path(`tranche-${step.k}`, "withdrawal.hex");
    if (!existsSync(f)) die(`tranche ${step.k + 1} is not solved yet (${f} missing)`);
    const tx = L.parseTx(L.unhex(readFileSync(f, "utf8").trim()));
    const b = QV.vault(v.master, v.first + step.k);
    const tpl = QV.template({ txid: v.plan.txid, vout: step.k }, step);
    const strip = (t) => L.hex(L.serializeLegacy({ ...t, ins: t.ins.map((x) => ({ ...x, scriptSig: new Uint8Array(0) })), outs: t.outs.map((o, i) => (i === 1 ? { ...o, script: o.script.slice(0, 2) } : o)) }));
    if (strip(tx) !== strip(tpl)) die(`tranche ${step.k + 1}: the withdrawal does not spend vault output ${step.k} to the planned hot address and amount`);
    QV.checkWithdrawal(tx, b.script, accept);
    return { tx, txid: QV.txid(tx), step, fundingTxid: v.plan.txid, index: v.first + step.k };
  });
}

async function cmdSolveTest() {
  const v = load();
  if (!v.test) die("solve-test is only for --test-level vaults");
  const planned = tranchePlan(v);
  const fundingTx = unsignedTx(v);
  const out = QV.withdrawals(v.master, v.first, fundingTx, planned, { pred: testLevel, tries: 5_000_000, testAccept: (sig) => sig.length === 20 });
  out.forEach((c) => writeFileSync(path(`tranche-${c.step.k}`, "withdrawal.hex"), QV.rawHex(c.tx) + "\n"));
  console.log(`${out.length} tranche(s) solved at test level`);
}

async function cmdSeal() {
  const v = load();
  if (!v.plan) die("plan the vault first");
  const chain = solvedChain(v);
  const sealed = await QV.sealWithdrawals(v.master, chain);
  const back = await QV.openWithdrawals(v.master, sealed);
  if (back.withdrawals.length !== chain.length || back.withdrawals.some((w, i) => w.hex !== QV.rawHex(chain[i].tx))) die("the sealed file did not open back to the same withdrawals");
  writeFileSync(path("withdrawals.kit.json"), JSON.stringify({ ...sealed, network: v.network, test: v.test }, null, 1));
  chain.forEach((c) => console.log(`tranche ${c.step.k + 1}: withdrawal ${c.txid} checked against ${v.test ? "the script rules at test level" : "the full consensus rules"}`));
  console.log(`\nsealed: ${path("withdrawals.kit.json")}. Keep copies of it; it opens only with your 24 words.`);
}

async function cmdFund() {
  const v = load();
  if (v.test && v.network === "main") die("test vault on mainnet");
  if (!existsSync(path("withdrawals.kit.json"))) die("seal the withdrawals first; never fund a vault before every withdrawal is solved and checked");
  solvedChain(v);
  const kit = readJson(path("withdrawals.kit.json"));
  const back = await QV.openWithdrawals(v.master, kit);
  if (back.fundingTxid !== v.plan.txid) die("the kit belongs to another funding transaction");
  if (!existsSync(path("funding-signed.hex"))) die("import the signed funding transaction first: node gpu/vault.mjs signed <dir> <hex>");
  const hexTx = readFileSync(path("funding-signed.hex"), "utf8").trim();
  if (QV.txid(L.parseTx(L.unhex(hexTx))) !== v.plan.txid) die("signed funding transaction does not match the plan");
  if (v.test) die("test-level withdrawals cannot be mined; this vault stops here");
  if (v.network !== "main" || !has("submit")) {
    console.log(hexTx);
    console.log(`\nfunding ${v.plan.txid} is ready. It is non-standard, so send it to a miner directly${v.network === "main" ? ": rerun with --submit to send it to MARA Slipstream" : ""}.`);
    return;
  }
  await new Slipstream().submit(hexTx, v.plan.txid);
  console.log(`funding ${v.plan.txid} sent to MARA Slipstream`);
}

async function askWords() {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const words = await new Promise((r) => rl.question("24 words: ", r));
  rl.close();
  return fromWords(words);
}

async function cmdWithdraw() {
  const kit = readJson(dir);
  const k = Number(rest[0]);
  const back = await QV.openWithdrawals(await askWords(), kit);
  const w = back.withdrawals[k - 1];
  if (!w) die(`tranche must be 1 to ${back.withdrawals.length}`);
  if (kit.network === "main" && has("submit")) {
    if (kit.test) die("test kit");
    await new Slipstream().submit(w.hex, w.txid);
    console.log(`withdrawal ${k} (${w.txid}) sent to MARA Slipstream`);
    return;
  }
  console.log(w.hex);
  console.log(`\nwithdrawal ${k}: ${w.txid}, pays ${w.slice} sats. Non-standard: send it to a miner directly${kit.network === "main" ? " (rerun with --submit for MARA Slipstream)" : ""}.`);
}

const usage = `usage:
  node gpu/vault.mjs new <dir> [--network main|signet|regtest] [--test-level]
  node gpu/vault.mjs plan <dir> --amount <sats> --tranches <n> --withdraw-fee-rate <sat/vB> --fund-fee-rate <sat/vB> --hot <addr,...> --change <addr> --utxo <txid:vout:sats:addr> [--utxo ...]
  node gpu/vault.mjs signed <dir> <signed funding hex>
  node gpu/vault.mjs solve-test <dir>
  node gpu/vault.mjs seal <dir>
  node gpu/vault.mjs fund <dir> [--submit]
  node gpu/vault.mjs withdraw <withdrawals.kit.json> <tranche> [--submit]`;
const run = { new: cmdNew, plan: cmdPlan, signed: cmdSigned, "solve-test": cmdSolveTest, seal: cmdSeal, fund: cmdFund, withdraw: cmdWithdraw }[cmd];
if (!run || !dir) { console.log(usage); process.exit(2); }
try { await run(); } catch (e) { die(e.message); }
