import { ripemd160 } from "./bitcoin.js";
import { legacySighash } from "./legacy.js";
import { big } from "./ecverify.js";
import { isStrictDer, sigParts, recoverKey, scriptCodeFor, roundSigs, SIGHASH_ALL } from "./qsb.js";
import { liftX } from "./ecverify.js";

export function usable(h, pred = isStrictDer) {
  if (!pred(h)) return false;
  const { r, s } = sigParts(h);
  return r > 0n && s > 0n && !!liftX(r, false);
}

const withInput = (tx, index, patch) => ({ ...tx, ins: tx.ins.map((x, k) => (k === index ? { ...x, ...patch } : x)) });

export function pinTry(b, tx, index) {
  if (!b.pinCode) b.pinCode = scriptCodeFor(b.script, [b.nonceSigs[0]]);
  const codeNonce = b.pinCode;
  const keyNonce = recoverKey(b.nonceSigs[0], big(legacySighash(tx, index, codeNonce, SIGHASH_ALL)));
  return keyNonce ? { keyNonce, h: ripemd160(keyNonce) } : null;
}

export function pinKey(b, tx, index, h) {
  return recoverKey(h, big(legacySighash(tx, index, b.script, h[h.length - 1])));
}

export function pinSearch(b, tx, index, { pred = isStrictDer, tries = 1e6, locktime = 0, sequence = 0 } = {}) {
  let lt = locktime, seq = sequence;
  for (let n = 0; n < tries; n++) {
    const cand = { ...withInput(tx, index, { sequence: seq >>> 0 }), locktime: lt >>> 0 };
    const t = pinTry(b, cand, index);
    if (t && usable(t.h, pred)) {
      const keyPuzzle = pinKey(b, cand, index, t.h);
      if (keyPuzzle) return { tx: cand, ...t, keyPuzzle, tries: n + 1 };
    }
    seq = (seq + 1) >>> 0;
    if (seq === sequence >>> 0) lt = (lt + 1) >>> 0;
  }
  return null;
}

export function roundTry(b, tx, index, r, picks) {
  const code = scriptCodeFor(b.script, roundSigs(b, r, picks));
  const keyNonce = recoverKey(b.nonceSigs[1 + r], big(legacySighash(tx, index, code, SIGHASH_ALL)));
  return keyNonce ? { code, keyNonce, h: ripemd160(keyNonce) } : null;
}

export function roundKey(tx, index, code, h) {
  return recoverKey(h, big(legacySighash(tx, index, code, h[h.length - 1])));
}

export function* subsets(n, k, rng) {
  for (;;) {
    const set = new Set();
    while (set.size < k) set.add(Math.floor(rng() * n));
    yield [...set];
  }
}

export function roundSearch(b, tx, index, r, { pred = isStrictDer, tries = 1e5, rng = Math.random } = {}) {
  const rd = b.params.rounds[r];
  const k = rd.signed + rd.bonus;
  const gen = subsets(b.params.n, k, rng);
  for (let n = 0; n < tries; n++) {
    const picks = gen.next().value;
    const t = roundTry(b, tx, index, r, picks);
    if (t && usable(t.h, pred)) {
      const keyPuzzle = roundKey(tx, index, t.code, t.h);
      if (keyPuzzle) return { picks, ...t, keyPuzzle, tries: n + 1 };
    }
  }
  return null;
}
