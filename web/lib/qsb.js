import { sha256 } from "./sha256.js";
import { ripemd160 } from "./bitcoin.js";
import { legacySighash, findAndDelete } from "./legacy.js";
import { liftX, recover, compress, big, N } from "./ecverify.js";
import { pushOf, numEncode } from "./script.js";

export const SIGHASH_ALL = 1;
export const DEFAULT = Object.freeze({ n: 150, rounds: [{ signed: 8, bonus: 1 }, { signed: 7, bonus: 2 }], dummyType: SIGHASH_ALL });
const enc = new TextEncoder();
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const op = (b) => Uint8Array.of(b);
const pushNum = (n) => (n === 0 ? op(0) : n >= 1 && n <= 16 ? op(0x50 + n) : pushOf(numEncode(BigInt(n))));

export const OP = { ROLL: 0x7a, MIN: 0xa3, DUP: 0x76, ADD: 0x93, HASH160: 0xa9, EQUALVERIFY: 0x88, OVER: 0x78, SWAP: 0x7c, RIPEMD160: 0xa6, CHECKSIGVERIFY: 0xad, CHECKMULTISIG: 0xae, CHECKMULTISIGVERIFY: 0xaf };

export function tinySig(r, s, hashType) {
  if (r < 1 || r > 127 || s < 1 || s > 127) throw new Error("tiny signature values must be 1..127");
  return Uint8Array.of(0x30, 0x06, 0x02, 0x01, r, 0x02, 0x01, s, hashType);
}

export function tinySigs(count, hashType, skip = 0, both = false) {
  const out = [];
  let k = 0;
  for (let r = 1; r <= 127 && out.length < count; r++) {
    if (!liftX(BigInt(r), false)) continue;
    if (both && !liftX(BigInt(r) + N, false)) continue;
    for (let s = 1; s <= 127 && out.length < count; s++) { if (k++ < skip) continue; out.push(tinySig(r, s, hashType)); }
  }
  if (out.length < count) throw new Error("not enough tiny signatures");
  return out;
}

export function horsKeys(seed, round, n) {
  const pre = [], com = [];
  for (let i = 0; i < n; i++) {
    const p = sha256(enc.encode(`OPEQ Quantum HORS v1|${round}|${i}`), seed).slice(0, 20);
    pre.push(p);
    com.push(ripemd160(sha256(p)));
  }
  return { pre, com };
}

export function isStrictDer(sig) {
  if (sig.length < 9 || sig.length > 73) return false;
  if (sig[0] !== 0x30 || sig[1] !== sig.length - 3) return false;
  const lenR = sig[3];
  if (5 + lenR >= sig.length) return false;
  const lenS = sig[5 + lenR];
  if (lenR + lenS + 7 !== sig.length) return false;
  if (sig[2] !== 0x02 || lenR === 0 || (sig[4] & 0x80)) return false;
  if (lenR > 1 && sig[4] === 0 && !(sig[5] & 0x80)) return false;
  if (sig[lenR + 4] !== 0x02 || lenS === 0 || (sig[lenR + 6] & 0x80)) return false;
  if (lenS > 1 && sig[lenR + 6] === 0 && !(sig[lenR + 7] & 0x80)) return false;
  return true;
}

export function sigParts(sig) {
  const lenR = sig[3];
  return { r: big(sig.subarray(4, 4 + lenR)), s: big(sig.subarray(6 + lenR, 6 + lenR + sig[5 + lenR])), type: sig[sig.length - 1] };
}

export function recoverKey(sig, z) {
  const { r, s } = sigParts(sig);
  if (r >= N || s >= N) return null;
  for (const high of [false, true]) for (const odd of [false, true]) { const Q = recover(z, r, s, odd, high); if (Q) return compress(Q); }
  return null;
}

export function build(seed, params = DEFAULT) {
  const { n, rounds, dummyType } = params;
  const nonceSigs = tinySigs(1 + rounds.length, SIGHASH_ALL, 0, true);
  const taken = new Set(nonceSigs.map((x) => x.join()));
  const dummies = tinySigs(n * rounds.length + nonceSigs.length, dummyType).filter((x) => !taken.has(x.join())).slice(0, n * rounds.length);
  const hors = rounds.map((_, r) => horsKeys(seed, r, n));
  const sel = rounds.map((rd) => rd.signed + rd.bonus);
  const items = [];
  const witness = [];
  for (let r = rounds.length - 1; r >= 0; r--) {
    const rd = rounds[r], k = sel[r];
    const add = (name) => { const label = `${r}:${name}`; items.push({ w: label }); witness.push(label); };
    add("keyPuzzle"); add("keyNonce");
    for (let i = k - 1; i >= 0; i--) add(`pub${i}`);
    for (let i = rd.signed - 1; i >= 0; i--) add(`pre${i}`);
    for (let i = k - 1; i >= 0; i--) add(`idx${i}`);
  }
  items.push({ w: "pin:keyPuzzle" }); witness.push("pin:keyPuzzle");
  items.push({ w: "pin:keyNonce" }); witness.push("pin:keyNonce");
  const parts = [];
  let ops = 0;
  const emit = (bytes, counted = 0) => { parts.push(bytes); ops += counted; };
  const depthOf = (pred) => { for (let j = items.length - 1; j >= 0; j--) if (pred(items[j])) return items.length - 1 - j; throw new Error("missing item"); };
  const rollW = (label) => { const d = depthOf((x) => x.w === label); emit(cat(pushNum(d), op(OP.ROLL)), 1); items.push(items.splice(items.length - 1 - d, 1)[0]); };
  emit(pushOf(nonceSigs[0]));
  emit(cat(op(OP.OVER), op(OP.CHECKSIGVERIFY), op(OP.RIPEMD160), op(OP.SWAP), op(OP.CHECKSIGVERIFY)), 5);
  items.pop(); items.pop();
  const layout = [];
  rounds.forEach((rd, r) => {
    const k = sel[r];
    for (let i = n - 1; i >= 0; i--) { emit(pushOf(hors[r].com[i])); items.push({ c: `${r}:${i}` }); }
    for (let i = n - 1; i >= 0; i--) { emit(pushOf(dummies[r * n + i])); items.push({ d: `${r}:${i}` }); }
    emit(op(0)); items.push({ zero: r });
    emit(pushOf(nonceSigs[1 + r])); items.push({ nonce: r });
    const isD = (x) => x.d !== undefined && x.d.startsWith(`${r}:`);
    const isC = (x) => x.c !== undefined && x.c.startsWith(`${r}:`);
    const steps = [];
    for (let i = 0; i < k; i++) {
      const signed = i < rd.signed;
      rollW(`${r}:idx${i}`);
      const maxD = n + 1;
      emit(cat(pushNum(maxD), op(OP.MIN)), 1);
      let offset = null;
      if (signed) {
        emit(op(OP.DUP), 1);
        items.push({ v: i });
        offset = n + 1 - i;
        emit(cat(pushNum(offset), op(OP.ADD), op(OP.ROLL)), 2);
        items.pop();
        items.splice(items.findIndex(isC), 1);
        items.push({ cpick: i });
        rollW(`${r}:pre${i}`);
        emit(cat(op(OP.HASH160), op(OP.EQUALVERIFY)), 2);
        items.pop(); items.pop();
      }
      emit(op(OP.ROLL), 1);
      items.pop();
      items.splice(items.findIndex(isD), 1);
      items.push({ chosen: `${r}:${i}` });
      steps.push({ signed, maxD, offset });
    }
    rollW(`${r}:keyNonce`);
    emit(cat(op(OP.DUP), op(OP.RIPEMD160)), 2);
    items.push({ puzzleSig: r });
    const m = k + 2;
    emit(pushNum(m)); items.push({ m: r });
    emit(cat(pushNum(2), op(OP.ROLL)), 1);
    items.push(items.splice(items.length - 3, 1)[0]);
    for (let i = 0; i < k; i++) rollW(`${r}:pub${i}`);
    rollW(`${r}:keyPuzzle`);
    emit(pushNum(m)); items.push({ n: r });
    const last = r === rounds.length - 1;
    emit(op(last ? OP.CHECKMULTISIG : OP.CHECKMULTISIGVERIFY), 1 + m);
    for (let i = 0; i < 2 * m + 3; i++) items.pop();
    if (last) items.push({ result: true });
    layout.push({ steps, m });
  });
  const script = cat(...parts);
  return { script, ops, nonceSigs, dummies, hors, params, layout, witness, size: script.length };
}

export function scriptCodeFor(script, sigs) {
  let code = script;
  for (const sg of sigs) code = findAndDelete(code, pushOf(sg)).script;
  return code;
}

export function roundSigs(b, r, picks, puzzleSig) {
  return [b.nonceSigs[1 + r], ...picks.map((j) => b.dummies[r * b.params.n + j]), ...(puzzleSig ? [puzzleSig] : [])];
}

export function roundState(b, tx, index, r, picks) {
  const code = scriptCodeFor(b.script, roundSigs(b, r, picks));
  const z = (type) => big(legacySighash(tx, index, code, type));
  const keyNonce = recoverKey(b.nonceSigs[1 + r], z(SIGHASH_ALL));
  const puzzleSig = keyNonce ? ripemd160(keyNonce) : null;
  return { code, keyNonce, puzzleSig, z };
}

export function pinState(b, tx, index) {
  const code = scriptCodeFor(b.script, [b.nonceSigs[0]]);
  const keyNonce = recoverKey(b.nonceSigs[0], big(legacySighash(tx, index, code, SIGHASH_ALL)));
  return { keyNonce, puzzleSig: keyNonce ? ripemd160(keyNonce) : null };
}

export function vIndices(n, picks) {
  const removed = [];
  return picks.map((j, i) => { const pos = j - removed.filter((x) => x < j).length; removed.push(j); return 2 + i + pos; });
}

export function witness(b, tx, index, picksByRound, puzzleKey = () => null, tweak = null) {
  const vals = {};
  const pin = pinState(b, tx, index);
  vals["pin:keyNonce"] = pin.keyNonce;
  vals["pin:keyPuzzle"] = puzzleKey("pin", pin, null) || new Uint8Array(33);
  b.params.rounds.forEach((rd, r) => {
    const picks = picksByRound[r];
    const st = roundState(b, tx, index, r, picks);
    vals[`${r}:keyNonce`] = st.keyNonce;
    vals[`${r}:keyPuzzle`] = puzzleKey(r, st, picks) || new Uint8Array(33);
    picks.forEach((j, i) => {
      const dummy = b.dummies[r * b.params.n + j];
      vals[`${r}:pub${i}`] = recoverKey(dummy, st.z(dummy[dummy.length - 1]));
      if (i < rd.signed) vals[`${r}:pre${i}`] = b.hors[r].pre[j];
    });
    vIndices(b.params.n, picks).forEach((v, i) => { vals[`${r}:idx${i}`] = numEncode(BigInt(v)); });
  });
  if (tweak) tweak(vals);
  const pushes = b.witness.map((label) => { const v = vals[label]; if (!v) throw new Error(`no value for ${label}`); return v; });
  return cat(...pushes.map((v) => (v.length === 0 ? op(0) : v.length === 1 && v[0] >= 1 && v[0] <= 16 ? op(0x50 + v[0]) : pushOf(v))));
}
