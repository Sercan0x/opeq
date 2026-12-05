import * as Q from "../web/lib/qsb.js";
import * as V from "../web/lib/qsbsolve.js";
import { nonceTable, pinParams, roundJob, unrank } from "../web/lib/qsbgpu.js";

export const testLevel = (h) => h[0] === 0x30 && h[3] >= 1 && h[3] <= 12 && h[5 + h[3]] >= 1 && 6 + h[3] + h[5 + h[3]] <= 19;

export function pinJobBin(b, tx) {
  const nt = nonceTable(b.nonceSigs[0]);
  const prm = pinParams(b, tx, 0);
  prm[45] = nt.count;
  const job = new Uint32Array(48 + 16448);
  job.set(prm, 0);
  job.set(nt.table, 48);
  return Buffer.from(job.buffer);
}

export function roundJobBin(b, pinTx, r) {
  const job = roundJob(b, pinTx, 0, r);
  const nt = nonceTable(b.nonceSigs[1 + r]);
  const hdr = new Uint32Array(16);
  hdr.set([0x51534252, job.n, job.k, nt.count, job.head.length, job.rest.length, job.total, 0]);
  hdr.set(job.midstate, 8);
  const chunks = new Uint8Array(job.n * 10);
  job.chunks.forEach((c, i) => chunks.set(c, i * 10));
  return { bin: Buffer.concat([Buffer.from(hdr.buffer), Buffer.from(nt.table.buffer), Buffer.from(job.head), Buffer.from(chunks), Buffer.from(job.rest)]), space: job.space, n: job.n, k: job.k };
}

export function picksOfRank(rank, n, k) {
  return unrank(BigInt(rank), n, k).map((pos) => n - 1 - pos);
}

export function checkPinHit(b, tx, nonce, c, pred) {
  const cand = V.nonceVary(tx, nonce);
  const t = V.pinTries(b, cand, 0)[c];
  if (!t || !V.usable(t.h, pred)) return null;
  const keyPuzzle = V.pinKey(b, cand, 0, t.h);
  return keyPuzzle ? { tx: cand, ...t, keyPuzzle, nonce } : null;
}

export function checkRoundHit(b, pinTx, r, rank, c, pred) {
  const rd = b.params.rounds[r];
  const picks = picksOfRank(rank, b.params.n, rd.signed + rd.bonus);
  const t = V.roundTries(b, pinTx, 0, r, picks)[c];
  if (!t || !V.usable(t.h, pred)) return null;
  const keyPuzzle = V.roundKey(pinTx, 0, t.code, t.h);
  return keyPuzzle ? { picks, ...t, keyPuzzle } : null;
}
