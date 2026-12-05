import { sha256 } from "./sha256.js";
import { serializeLegacy, hex } from "./legacy.js";
import * as Q from "./qsb.js";
import * as V from "./qsbsolve.js";

const enc = new TextEncoder();
export const TAG = "OPEQ Quantum vault v1";
export const SPEND_VBYTES = 11200;
export const VAULT_OUT_EXTRA = 12;

export function vaultSeed(master, index) {
  return sha256(enc.encode(`${TAG}|${index}`), master);
}

export function vault(master, index, params = Q.DEFAULT) {
  return Q.build(vaultSeed(master, index), params);
}

export const txid = (tx) => hex(sha256(sha256(serializeLegacy(tx))).reverse());
const unhexRev = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16))).reverse();

export function plan({ total, tranches, feeRate, hotScripts }) {
  if (typeof total !== "bigint" || total <= 0n) throw new Error("total must be a positive bigint of satoshis");
  if (!Number.isInteger(tranches) || tranches < 1 || tranches > 50) throw new Error("tranches must be 1 to 50");
  if (!Array.isArray(hotScripts) || hotScripts.length !== tranches) throw new Error("pass one fresh hot-wallet output script per tranche");
  if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > 500) throw new Error("fee rate must be 1 to 500 sat/vB");
  const fee = BigInt(Math.ceil(SPEND_VBYTES * feeRate));
  const steps = [];
  let left = total;
  for (let k = 0; k < tranches; k++) {
    const remaining = tranches - k;
    const out = left - fee;
    if (out <= 0n) throw new Error("the vault cannot pay the fees for this many tranches");
    const slice = remaining === 1 ? out : out / BigInt(remaining);
    const next = out - slice;
    if (slice < 546n || (remaining > 1 && next < 546n)) throw new Error("a tranche would be dust; use fewer tranches or a larger amount");
    steps.push({ k, input: left, slice, next, fee, hot: hotScripts[k] });
    left = next;
  }
  return { total, fee, steps };
}

export const NONCE_OUT = () => ({ value: 0n, script: Uint8Array.of(0x6a, 0x08, 0, 0, 0, 0, 0, 0, 0, 0) });

export function template(prev, step, vaultScriptNext) {
  const outs = [];
  if (step.next > 0n) outs.push({ value: step.next, script: vaultScriptNext });
  outs.push({ value: step.slice, script: step.hot }, NONCE_OUT());
  return { version: 1, locktime: 0, ins: [{ txid: unhexRev(prev.txid), vout: prev.vout, scriptSig: new Uint8Array(0), sequence: 0 }], outs };
}

export function solveTranche(b, txTemplate, { pred, tries = 1e9, rng = Math.random, onProgress } = {}) {
  const pin = V.pinSearch(b, txTemplate, 0, { pred, tries });
  if (!pin) return null;
  if (onProgress) onProgress("pinned");
  const rounds = [];
  for (let r = 0; r < b.params.rounds.length; r++) {
    const res = V.roundSearch(b, pin.tx, 0, r, { pred, tries, rng });
    if (!res) return null;
    rounds.push(res);
    if (onProgress) onProgress(`round ${r + 1}`);
  }
  const keys = { pin: pin.keyPuzzle };
  rounds.forEach((x, r) => { keys[r] = x.keyPuzzle; });
  const scriptSig = Q.witness(b, pin.tx, 0, rounds.map((x) => x.picks), (tag) => keys[tag], (vals) => {
    vals["pin:keyNonce"] = pin.keyNonce;
    rounds.forEach((x, r) => { vals[`${r}:keyNonce`] = x.keyNonce; });
  });
  const tx = { ...pin.tx, ins: [{ ...pin.tx.ins[0], scriptSig }] };
  return { tx, txid: txid(tx), puzzles: [pin.h, ...rounds.map((x) => x.h)], keys, picks: rounds.map((x) => x.picks) };
}

export function ladder(master, firstIndex, fundingOutpoint, planned, opts = {}) {
  const out = [];
  let prev = fundingOutpoint;
  for (const step of planned.steps) {
    const b = vault(master, firstIndex + step.k, opts.params);
    const nextScript = step.next > 0n ? vault(master, firstIndex + step.k + 1, opts.params).script : null;
    const t = template(prev, step, nextScript);
    const solved = solveTranche(b, t, opts);
    if (!solved) throw new Error(`tranche ${step.k + 1} could not be solved`);
    out.push({ ...solved, step, vaultScript: b.script });
    prev = { txid: solved.txid, vout: 0 };
  }
  return out;
}

export function rawHex(tx) { return hex(serializeLegacy(tx)); }

const KIT_TAG = "OPEQ Quantum withdrawals v1";
async function kitKey(master) {
  const raw = sha256(enc.encode(KIT_TAG), master);
  try { return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); } finally { raw.fill(0); }
}

export async function sealWithdrawals(master, chain) {
  const body = enc.encode(JSON.stringify({ v: 1, withdrawals: chain.map((c) => ({ txid: c.txid, hex: rawHex(c.tx), slice: String(c.step.slice), next: String(c.step.next), fee: String(c.step.fee) })) }));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(KIT_TAG) }, await kitKey(master), body));
  return { format: KIT_TAG, iv: hex(iv), data: hex(ct) };
}

export async function openWithdrawals(master, sealed) {
  if (!sealed || sealed.format !== KIT_TAG || !/^[0-9a-f]{24}$/.test(sealed.iv) || !/^([0-9a-f]{2})+$/.test(sealed.data)) throw new Error("not an OPEQ Quantum withdrawal file");
  const un = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
  let pt;
  try { pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: un(sealed.iv), additionalData: enc.encode(KIT_TAG) }, await kitKey(master), un(sealed.data)); }
  catch { throw new Error("these withdrawals belong to other words, or the file was changed"); }
  return JSON.parse(new TextDecoder().decode(pt));
}
