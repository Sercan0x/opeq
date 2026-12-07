import { sha256 } from "./sha256.js";
import { serializeLegacy, hex } from "./legacy.js";
import * as Q from "./qsb.js";
import * as V from "./qsbsolve.js";
import * as S from "./script.js";

const enc = new TextEncoder();
export const TAG = "OPEQ Quantum vault v1";

const checkIndex = (i) => { if (!Number.isSafeInteger(i) || i < 0) throw new Error("vault index must be a non-negative whole number"); return i; };

export function vaultSeed(master, index) {
  return sha256(enc.encode(`${TAG}|${checkIndex(index)}`), master);
}

export function vault(master, index, params = Q.DEFAULT) {
  return vaultFromSeed(vaultSeed(master, index), params);
}

export function vaultFromSeed(seed, params = Q.DEFAULT) {
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new Error("vault seed must be 32 bytes");
  const b = Q.build(seed, params);
  if (b.script.length > 10000 || b.ops > 201) throw new Error("these vault settings break Bitcoin's script limits");
  return b;
}

export const txid = (tx) => hex(sha256(sha256(serializeLegacy(tx))).reverse());
const unhexRev = (h) => {
  if (typeof h !== "string" || !/^[0-9a-f]{64}$/.test(h)) throw new Error("txid must be 64 lowercase hex characters");
  return Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16))).reverse();
};

export const WITHDRAW_VBYTES = 1400;
export const MAX_MONEY = 2_100_000_000_000_000n;
export const MAX_TRANCHES = 10;

export function isPayable(sc) {
  if (!(sc instanceof Uint8Array)) return false;
  const n = sc.length;
  if (n === 22 && sc[0] === 0x00 && sc[1] === 0x14) return true;
  if (n === 34 && sc[0] === 0x00 && sc[1] === 0x20) return true;
  if (n === 34 && sc[0] === 0x51 && sc[1] === 0x20) return true;
  if (n === 25 && sc[0] === 0x76 && sc[1] === 0xa9 && sc[2] === 0x14 && sc[23] === 0x88 && sc[24] === 0xac) return true;
  if (n === 23 && sc[0] === 0xa9 && sc[1] === 0x14 && sc[22] === 0x87) return true;
  return false;
}

export function plan({ total, tranches, feeRate, hotScripts, withdrawVbytes = WITHDRAW_VBYTES }) {
  if (typeof total !== "bigint" || total <= 0n || total > MAX_MONEY) throw new Error("total must be a positive bigint of satoshis, at most 21 million BTC");
  if (!Number.isInteger(tranches) || tranches < 1 || tranches > MAX_TRANCHES) throw new Error(`tranches must be 1 to ${MAX_TRANCHES}`);
  if (!Array.isArray(hotScripts) || hotScripts.length !== tranches) throw new Error("pass one fresh hot-wallet output script per tranche");
  if (!hotScripts.every(isPayable)) throw new Error("every hot address must be a normal P2WPKH, P2WSH, P2TR, P2PKH or P2SH output script");
  if (new Set(hotScripts.map(hex)).size !== tranches) throw new Error("use a different hot address for every tranche");
  if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > 500) throw new Error("fee rate must be 1 to 500 sat/vB");
  if (!Number.isInteger(withdrawVbytes) || withdrawVbytes < 100 || withdrawVbytes > 4000) throw new Error("bad withdrawal size");
  const fee = BigInt(Math.ceil(withdrawVbytes * feeRate));
  const each = total / BigInt(tranches);
  const steps = [];
  for (let k = 0; k < tranches; k++) {
    const amount = k === tranches - 1 ? total - each * BigInt(tranches - 1) : each;
    const slice = amount - fee;
    if (slice < 546n) throw new Error("a tranche would be dust; use fewer tranches or a larger amount");
    steps.push({ k, amount, slice, fee, hot: hotScripts[k] });
  }
  const fundingBytes = 10 + 41 + 9 + tranches * (9 + 2 + 9781) + 43;
  return { total, fee, steps, fundingBytes, fundingFee: BigInt(Math.ceil(fundingBytes * feeRate)) };
}

export function fundingOutputs(master, firstIndex, planned, params) {
  checkIndex(firstIndex);
  return planned.steps.map((s) => ({ value: s.amount, script: vault(master, firstIndex + s.k, params).script }));
}

export function checkFunding(master, firstIndex, fundingTx, planned, params) {
  checkIndex(firstIndex);
  if (!fundingTx || !Array.isArray(fundingTx.ins) || !Array.isArray(fundingTx.outs)) throw new Error("pass the funding transaction itself");
  if (!fundingTx.ins.length || fundingTx.ins.some((x) => x.scriptSig && x.scriptSig.length)) throw new Error("the funding transaction must spend only SegWit or Taproot inputs, so its txid cannot change after signing");
  planned.steps.forEach((s) => {
    const o = fundingTx.outs[s.k];
    const want = vault(master, firstIndex + s.k, params).script;
    if (!o || o.value !== s.amount || hex(o.script) !== hex(want)) throw new Error(`funding output ${s.k} does not pay vault ${firstIndex + s.k} exactly ${s.amount} sats`);
  });
  return txid(fundingTx);
}

export const NONCE_OUT = () => ({ value: 0n, script: Uint8Array.of(0x6a, 0x08, 0, 0, 0, 0, 0, 0, 0, 0) });

export function template(prev, step) {
  if (!Number.isInteger(prev.vout) || prev.vout < 0 || prev.vout > 0xffff) throw new Error("bad funding output index");
  if (!isPayable(step.hot)) throw new Error("bad hot address script");
  return { version: 1, locktime: 0, ins: [{ txid: unhexRev(prev.txid), vout: prev.vout, scriptSig: new Uint8Array(0), sequence: 0 }], outs: [{ value: step.slice, script: step.hot }, NONCE_OUT()] };
}

export function solveTranche(b, txTemplate, { pred, tries = 1e9, rng = Math.random, onProgress, keyFilter } = {}) {
  const pin = V.pinSearch(b, txTemplate, 0, { pred, tries, keyFilter });
  if (!pin) return null;
  if (onProgress) onProgress("pinned");
  const rounds = [];
  for (let r = 0; r < b.params.rounds.length; r++) {
    const res = V.roundSearch(b, pin.tx, 0, r, { pred, tries, rng, keyFilter });
    if (!res) return null;
    rounds.push(res);
    if (onProgress) onProgress(`round ${r + 1}`);
  }
  return assembleWithdrawal(b, pin, rounds);
}

export function assembleWithdrawal(b, pin, rounds) {
  const keys = { pin: pin.keyPuzzle };
  rounds.forEach((x, r) => { keys[r] = x.keyPuzzle; });
  const scriptSig = Q.witness(b, pin.tx, 0, rounds.map((x) => x.picks), (tag) => keys[tag], (vals) => {
    vals["pin:keyNonce"] = pin.keyNonce;
    rounds.forEach((x, r) => { vals[`${r}:keyNonce`] = x.keyNonce; });
  });
  const tx = { ...pin.tx, ins: [{ ...pin.tx.ins[0], scriptSig }] };
  return { tx, txid: txid(tx), puzzles: [pin.h, ...rounds.map((x) => x.h)], keys, picks: rounds.map((x) => x.picks) };
}

export function checkWithdrawal(tx, vaultScript, testAccept) {
  const flags = S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT) & ~(testAccept ? S.F.DERSIG : 0);
  const r = S.verifyScript(tx.ins[0].scriptSig, vaultScript, flags, { tx, index: 0, accept: testAccept });
  if (!r.ok) throw new Error(`a solved withdrawal fails Bitcoin's script rules (${r.error}); do not fund this vault`);
  return true;
}

export function withdrawals(master, firstIndex, fundingTx, planned, opts = {}) {
  const fundingTxid = checkFunding(master, firstIndex, fundingTx, planned, opts.params);
  return planned.steps.map((step) => {
    const b = vault(master, firstIndex + step.k, opts.params);
    const solved = solveTranche(b, template({ txid: fundingTxid, vout: step.k }, step), opts);
    if (!solved) throw new Error(`tranche ${step.k + 1} could not be solved`);
    checkWithdrawal(solved.tx, b.script, opts.testAccept);
    return { ...solved, step, vaultScript: b.script, fundingTxid, index: firstIndex + step.k };
  });
}

export function rawHex(tx) { return hex(serializeLegacy(tx)); }

const KIT_TAG = "OPEQ Quantum withdrawals v1";
async function kitKey(master) {
  const raw = sha256(enc.encode(KIT_TAG), master);
  try { return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); } finally { raw.fill(0); }
}

const kitAad = (fundingTxid, first) => enc.encode(`${KIT_TAG}|${fundingTxid}|${first}`);

export async function sealWithdrawals(master, chain, meta) {
  if (!chain.length) throw new Error("nothing to seal");
  const fundingTxid = chain[0].fundingTxid, first = chain[0].index;
  if (!/^[0-9a-f]{64}$/.test(fundingTxid || "") || !chain.every((c, i) => c.fundingTxid === fundingTxid && c.index === first + i)) throw new Error("withdrawals must come from one funding transaction, in order");
  const body = enc.encode(JSON.stringify({ v: 1, fundingTxid, first, withdrawals: chain.map((c) => ({ txid: c.txid, hex: c.hex || rawHex(c.tx), amount: String(c.step.amount), slice: String(c.step.slice), fee: String(c.step.fee) })), ...(meta ? { meta } : {}) }));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: kitAad(fundingTxid, first) }, await kitKey(master), body));
  return { format: KIT_TAG, fundingTxid, first, iv: hex(iv), data: hex(ct) };
}

export async function openWithdrawals(master, sealed) {
  if (!sealed || sealed.format !== KIT_TAG || typeof sealed.iv !== "string" || !/^[0-9a-f]{24}$/.test(sealed.iv) || typeof sealed.data !== "string" || sealed.data.length % 2 || sealed.data.length > 2_000_000 || !/^[0-9a-f]+$/.test(sealed.data) || !/^[0-9a-f]{64}$/.test(sealed.fundingTxid || "") || !Number.isSafeInteger(sealed.first) || sealed.first < 0) throw new Error("not an OPEQ Quantum withdrawal file");
  const un = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
  let pt;
  try { pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: un(sealed.iv), additionalData: kitAad(sealed.fundingTxid, sealed.first) }, await kitKey(master), un(sealed.data)); }
  catch { throw new Error("these withdrawals belong to other words, or the file was changed"); }
  const out = JSON.parse(new TextDecoder().decode(pt));
  if (out.v !== 1 || out.fundingTxid !== sealed.fundingTxid || out.first !== sealed.first || !Array.isArray(out.withdrawals)) throw new Error("unsupported withdrawal file");
  return out;
}
