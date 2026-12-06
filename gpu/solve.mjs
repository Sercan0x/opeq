import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, openSync, closeSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";
import { pinJobBin, roundJobBin, checkPinHit as cph, checkRoundHit as crh, testLevel } from "./jobs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const REMOTE = "/root/w";

const [cmd, dir, ...rest] = process.argv.slice(2);
const statePath = () => join(dir, "state.json");
const load = () => JSON.parse(readFileSync(statePath(), "utf8"));
const save = (s) => { const tmp = statePath() + ".tmp"; writeFileSync(tmp, JSON.stringify(s, null, 1), { mode: 0o600 }); chmodSync(tmp, 0o600); renameSync(tmp, statePath()); };
const unhex = (h) => L.unhex(h);
const TEST = !!process.env.QSB_TEST_LEVEL;
const MODE = TEST ? 3 : 0;
const pred = TEST ? testLevel : undefined;
const checkPinHit = (b, tx, n, c) => cph(b, tx, n, c, pred);
const checkRoundHit = (b, tx, r, rank, c) => crh(b, tx, r, rank, c, pred);
const PIN_BLOCKS_RUN = TEST ? 1 : 64;
const ROUND_UNIT_RUN = TEST ? 2n ** 24n : 2n ** 37n;

function vaultOf(s) { return s.seed ? QV.vaultFromSeed(unhex(s.seed)) : QV.vault(unhex(s.master), s.index); }
function stepOf(s) { return { k: s.vout, amount: BigInt(s.amount), slice: BigInt(s.slice), fee: BigInt(s.fee), hot: unhex(s.hot) }; }
function templateOf(s) { return QV.template({ txid: s.fundingTxid, vout: s.vout }, stepOf(s)); }

function ssh(s, command, input) {
  return execFileSync("ssh", ["-i", process.env.HOME + "/.ssh/opeq_vast", "-p", String(s.port), "-o", "BatchMode=yes", "-o", "LogLevel=ERROR", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=20", `root@${s.host}`, command], { encoding: "utf8", input, maxBuffer: 64 << 20 });
}
function scp(s, files) {
  execFileSync("scp", ["-q", "-i", process.env.HOME + "/.ssh/opeq_vast", "-P", String(s.port), "-o", "LogLevel=ERROR", ...files, `root@${s.host}:${REMOTE}/`]);
}

function init() {
  const setup = JSON.parse(readFileSync(rest[0], "utf8"));
  const setupDir = dirname(rest[0]);
  if (existsSync(join(setupDir, "withdrawal.hex"))) throw new Error("this vault is already solved; never solve a vault twice");
  if (existsSync(statePath())) throw new Error(`${dir} already holds a session; never solve a vault twice`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const fundingTx = L.parseTx(unhex(setup.fundingUnsignedHex));
  const vout = setup.vout || 0;
  if (!Number.isInteger(vout) || vout < 0 || vout >= fundingTx.outs.length) throw new Error("bad vault output index");
  const plan = QV.plan({ total: BigInt(setup.amount), tranches: 1, feeRate: setup.feeRate, hotScripts: [unhex(setup.hot)] });
  const secret = setup.seed ? { seed: setup.seed } : { master: setup.master };
  const b = setup.seed ? QV.vaultFromSeed(unhex(setup.seed)) : QV.vault(unhex(setup.master), setup.index);
  if (!fundingTx.ins.length || fundingTx.ins.some((x) => x.scriptSig.length)) throw new Error("the funding transaction must spend only SegWit or Taproot inputs");
  const o = fundingTx.outs[vout];
  if (o.value !== BigInt(setup.amount) || L.hex(o.script) !== L.hex(b.script)) throw new Error(`funding output ${vout} does not pay this vault exactly ${setup.amount} sats`);
  if (!!setup.test !== TEST) throw new Error(setup.test ? "this is a test-level vault: run with QSB_TEST_LEVEL=1" : "this is a real vault: unset QSB_TEST_LEVEL");
  const fundingTxid = QV.txid(fundingTx);
  const st = plan.steps[0];
  try { closeSync(openSync(join(setupDir, "session.lock"), "wx", 0o600)); } catch { throw new Error(`a solver session was already started for this vault (${join(setupDir, "session.lock")}); never solve a vault twice`); }
  writeFileSync(join(setupDir, "session.lock"), dir + "\n");
  save({ test: TEST, ...secret, index: setup.index, vout, fundingTxid, amount: String(st.amount), slice: String(st.slice), fee: String(st.fee), hot: setup.hot, phase: "pin", units: [], nextPin: 0, nextRound: [0, 0], found: {}, gpuSeconds: 0 });
  console.log(`session ready: vault ${setup.index}, funding ${fundingTxid}`);
}

function connect() {
  const s = load();
  s.host = rest[0]; s.port = Number(rest[1]);
  const out = ssh(s, `mkdir -p ${REMOTE} && nvidia-smi --query-gpu=name --format=csv,noheader | wc -l && nvidia-smi --query-gpu=name --format=csv,noheader | head -1`).trim().split("\n");
  s.gpus = Number(out[0]); s.gpuName = out[1];
  scp(s, ["qsb_common.cuh", "qsb_pin.cu", "qsb_round.cu"].map((f) => join(here, f)));
  ssh(s, `cd ${REMOTE} && nvcc -O3 -arch=native -o qsb_pin qsb_pin.cu && nvcc -O3 -arch=native -o qsb_round qsb_round.cu && echo built`);
  s.uploaded = {};
  for (const u of s.units) if (!u.done) u.done = "lost";
  save(s);
  console.log(`connected: ${s.gpus} x ${s.gpuName}, kernels built`);
}

function ensureJobs(s) {
  if (s.phase === "pin" && !s.uploaded.pin) {
    writeFileSync(join(dir, "pin.bin"), pinJobBin(vaultOf(s), templateOf(s)));
    scp(s, [join(dir, "pin.bin")]);
    s.uploaded.pin = true;
  }
  if (s.phase === "rounds") {
    const b = vaultOf(s);
    const pinTx = QV.template({ txid: s.fundingTxid, vout: s.vout }, stepOf(s));
    const tx = checkPinHit(b, pinTx, s.found.pin.nonce, s.found.pin.c).tx;
    for (const r of [0, 1]) if (!s.uploaded[`round${r}`]) {
      const j = roundJobBin(b, tx, r);
      writeFileSync(join(dir, `round${r}.bin`), j.bin);
      scp(s, [join(dir, `round${r}.bin`)]);
      s.uploaded[`round${r}`] = true;
      s.space = String(j.space);
    }
  }
}

function launch(s, gpu) {
  const id = s.units.length;
  let cmdline, unit;
  if (s.phase === "pin") {
    const nhi = s.nextPin; s.nextPin += PIN_BLOCKS_RUN;
    cmdline = TEST ? `./qsb_pin pin.bin ${nhi} 0 16777216 ${MODE} ${gpu}` : `./qsb_pin pin.bin ${nhi} 0 0 ${MODE} ${gpu} ${PIN_BLOCKS_RUN}`;
    unit = { id, gpu, kind: "pin", nhi, blocks: PIN_BLOCKS_RUN };
  } else {
    const open = [0, 1].filter((r) => !s.found[`round${r}`]);
    if (!open.length) return;
    const running = (r) => s.units.filter((u) => !u.done && u.kind === `round${r}`).length;
    const r = open.sort((a, b) => running(a) - running(b) || a - b)[0];
    const start = BigInt(s.nextRound[r]) * ROUND_UNIT_RUN;
    if (start >= BigInt(s.space)) return;
    const count = BigInt(s.space) - start < ROUND_UNIT_RUN ? BigInt(s.space) - start : ROUND_UNIT_RUN;
    s.nextRound[r]++;
    cmdline = `./qsb_round round${r}.bin ${start} ${count} ${MODE} ${gpu}`;
    unit = { id, gpu, kind: `round${r}`, start: String(start), count: String(count) };
  }
  ssh(s, `cd ${REMOTE}; nohup sh -c '${cmdline} > u${id}.out 2> u${id}.err & echo $! > u${id}.pid; wait $!; echo $? > u${id}.fin' > /dev/null 2>&1 & sleep 1; cat u${id}.pid`);
  unit.t0 = Date.now();
  s.units.push(unit);
}

function stopUnits(s, kind) {
  const pids = s.units.filter((u) => !u.done && u.kind === kind).map((u) => u.id);
  if (!pids.length) return;
  ssh(s, `cd ${REMOTE} && for i in ${pids.join(" ")}; do [ -f u$i.pid ] && kill $(cat u$i.pid) 2>/dev/null; done; true`);
  for (const u of s.units) if (!u.done && u.kind === kind) { u.done = "stopped"; s.gpuSeconds += (Date.now() - u.t0) / 1000; }
}

function tick() {
  const s = load();
  if (!!s.test !== TEST) throw new Error(s.test ? "this session is test-level: run with QSB_TEST_LEVEL=1" : "this session is real: unset QSB_TEST_LEVEL");
  if (s.phase === "done") { console.log("done:", join(dir, "withdrawal.hex")); return; }
  ensureJobs(s);
  const live = s.units.filter((u) => !u.done);
  const report = live.length ? ssh(s, `cd ${REMOTE} && for i in ${live.map((u) => u.id).join(" ")}; do echo "== $i $( [ -f u$i.fin ] && cat u$i.fin || echo run)"; grep -E '^(HIT|RHIT|NHIDONE)' u$i.out 2>/dev/null; done; true`) : "";
  const b = vaultOf(s);
  let cur = null;
  for (const line of report.split("\n")) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "==") { cur = /^\d+$/.test(p[1] || "") ? s.units[Number(p[1])] : undefined; if (!cur || cur.done) { cur = null; continue; } if (p[2] !== "run") { cur.done = p[2] === "0" ? "ok" : "exit " + p[2]; s.gpuSeconds += (Date.now() - cur.t0) / 1000; } continue; }
    if (!cur) continue;
    if ((p[0] === "HIT" && !(p.length === 4 && p.slice(1).every((x) => /^\d{1,10}$/.test(x)))) || (p[0] === "RHIT" && !(p.length === 3 && /^\d{1,20}$/.test(p[1]) && /^\d{1,2}$/.test(p[2])))) continue;
    if ((p[0] === "HIT" || p[0] === "RHIT")) { const key = cur.id + ":" + p.slice(1).join(":"); s.seen = s.seen || {}; if (s.seen[key]) continue; s.seen[key] = 1; }
    if (p[0] === "HIT" && s.phase === "pin" && !s.found.pin) {
      const nonce = Number(p[1]) * 2 ** 32 + Number(p[2]), c = Number(p[3]);
      if (checkPinHit(b, templateOf(s), nonce, c)) { s.found.pin = { nonce, c }; console.log(`pinning solved: nonce ${nonce}, key ${c}`); }
      else console.log(`GPU pin hit ${nonce}/${c} rejected by the CPU check`);
    }
    if (p[0] === "RHIT" && s.phase === "rounds") {
      const r = Number(cur.kind.slice(5));
      if (s.found[`round${r}`]) continue;
      const pinTx = checkPinHit(b, templateOf(s), s.found.pin.nonce, s.found.pin.c).tx;
      if (checkRoundHit(b, pinTx, r, p[1], Number(p[2]))) { s.found[`round${r}`] = { rank: p[1], c: Number(p[2]) }; console.log(`round ${r + 1} solved: subset ${p[1]}, key ${p[2]}`); }
      else console.log(`GPU round ${r + 1} hit ${p[1]}/${p[2]} rejected by the CPU check`);
    }
  }
  if (s.phase === "pin" && s.found.pin) { stopUnits(s, "pin"); s.phase = "rounds"; ensureJobs(s); }
  if (s.phase === "rounds") for (const r of [0, 1]) if (s.found[`round${r}`]) stopUnits(s, `round${r}`);
  if (s.phase === "rounds" && s.found.round0 && s.found.round1) {
    const pin = checkPinHit(b, templateOf(s), s.found.pin.nonce, s.found.pin.c);
    const rounds = [0, 1].map((r) => checkRoundHit(b, pin.tx, r, s.found[`round${r}`].rank, s.found[`round${r}`].c));
    const solved = QV.assembleWithdrawal(b, pin, rounds);
    QV.checkWithdrawal(solved.tx, b.script, TEST ? (sig) => sig.length === 20 : undefined);
    writeFileSync(join(dir, "withdrawal.hex"), QV.rawHex(solved.tx));
    s.phase = "done"; s.withdrawalTxid = solved.txid;
    save(s);
    console.log(`withdrawal solved and checked against ${TEST ? "the script rules at test level" : "the full consensus rules"}: ${solved.txid}`);
    return;
  }
  for (let g = 0; g < s.gpus; g++) if (!s.units.some((u) => !u.done && u.gpu === g)) launch(s, g);
  const liveNow = s.units.filter((u) => !u.done);
  const gpuH = (s.gpuSeconds + liveNow.reduce((a, u) => a + (Date.now() - u.t0) / 1000, 0)) / 3600;
  console.log(`${new Date().toISOString().slice(11, 19)} phase ${s.phase}${s.found.round0 ? " (round 1 solved)" : ""}${s.found.round1 ? " (round 2 solved)" : ""}, ${liveNow.length} units running (${liveNow.map((u) => u.kind).join(",")}), ${gpuH.toFixed(1)} GPU-hours used`);
  save(s);
}

const run = { init, connect, tick }[cmd];
if (run && dir) { try { run(); } catch (e) { console.error(e.message); process.exit(1); } }
else { console.log("usage: node gpu/solve.mjs init <dir> <setup.json> | connect <dir> <host> <port> | tick <dir>"); process.exit(2); }
