import { sha256 } from "./sha256.js";

export const SIGHASH_ALL = 1, SIGHASH_NONE = 2, SIGHASH_SINGLE = 3, SIGHASH_ANYONECANPAY = 0x80;
export const OP_CODESEPARATOR = 0xab;

const concat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const unhex = (s) => { if (!/^([0-9a-f]{2})*$/i.test(s)) throw new Error("bad hex"); return Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16)); };
const u32 = (v) => Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
const u64 = (v) => { const o = new Uint8Array(8); let x = BigInt.asUintN(64, BigInt(v)); for (let i = 0; i < 8; i++) { o[i] = Number(x & 255n); x >>= 8n; } return o; };
export function varint(n) {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 255, n >> 8);
  if (n <= 0xffffffff) return concat(Uint8Array.of(0xfe), u32(n));
  return concat(Uint8Array.of(0xff), u64(n));
}

export function parseTx(bytes) {
  const r = parseTxAt(bytes, 0);
  if (r.end !== bytes.length) throw new Error("trailing bytes after the transaction");
  return r.tx;
}

export function parseTxAt(bytes, start) {
  let p = start;
  const rd = (n) => { if (p + n > bytes.length) throw new Error("truncated transaction"); const o = bytes.subarray(p, p + n); p += n; return o; };
  const rdU32 = () => { const b = rd(4); return (b[0] | (b[1] << 8) | (b[2] << 16)) + b[3] * 2 ** 24; };
  const vi = () => {
    const f = rd(1)[0];
    if (f < 0xfd) return f;
    if (f === 0xfd) { const x = rd(2); return x[0] | (x[1] << 8); }
    if (f === 0xfe) return rdU32();
    const lo = rdU32(), hi = rdU32();
    return hi * 2 ** 32 + lo;
  };
  const version = rdU32();
  let segwit = false;
  if (bytes[p] === 0 && bytes[p + 1] === 1) { segwit = true; p += 2; }
  const nin = vi();
  const ins = [];
  for (let i = 0; i < nin; i++) {
    const txid = rd(32).slice();
    const vout = rdU32();
    const scriptSig = rd(vi()).slice();
    const sequence = rdU32();
    ins.push({ txid, vout, scriptSig, sequence, witness: [] });
  }
  const nout = vi();
  const outs = [];
  for (let i = 0; i < nout; i++) {
    const v = rd(8);
    let value = 0n;
    for (let k = 7; k >= 0; k--) value = (value << 8n) | BigInt(v[k]);
    outs.push({ value, script: rd(vi()).slice() });
  }
  if (segwit) for (const inp of ins) { const n = vi(); for (let k = 0; k < n; k++) inp.witness.push(rd(vi()).slice()); }
  const locktime = rdU32();
  return { tx: { version, ins, outs, locktime }, end: p };
}

export function serializeLegacy(tx) {
  const parts = [u32(tx.version >>> 0), varint(tx.ins.length)];
  for (const i of tx.ins) parts.push(i.txid, u32(i.vout >>> 0), varint(i.scriptSig.length), i.scriptSig, u32(i.sequence >>> 0));
  parts.push(varint(tx.outs.length));
  for (const o of tx.outs) parts.push(u64(o.value), varint(o.script.length), o.script);
  parts.push(u32(tx.locktime >>> 0));
  return concat(...parts);
}

export function scriptOps(script) {
  const ops = [];
  let p = 0;
  while (p < script.length) {
    const start = p, op = script[p++];
    let n = -1;
    if (op === 0) n = 0;
    else if (op >= 1 && op <= 75) n = op;
    else if (op === 76) { if (p + 1 > script.length) return { ops, bad: true }; n = script[p]; p += 1; }
    else if (op === 77) { if (p + 2 > script.length) return { ops, bad: true }; n = script[p] | (script[p + 1] << 8); p += 2; }
    else if (op === 78) { if (p + 4 > script.length) return { ops, bad: true }; n = (script[p] | (script[p + 1] << 8) | (script[p + 2] << 16)) + script[p + 3] * 2 ** 24; p += 4; }
    if (n >= 0) {
      if (p + n > script.length) return { ops, bad: true };
      ops.push({ op, data: script.subarray(p, p + n), start, end: p + n });
      p += n;
    } else ops.push({ op, data: null, start, end: p });
  }
  return { ops, bad: false };
}

export function removeCodeSeparators(script) {
  const { ops } = scriptOps(script);
  const keep = [];
  let last = 0;
  for (const o of ops) if (o.op === OP_CODESEPARATOR) { keep.push(script.subarray(last, o.start)); last = o.end; }
  keep.push(script.subarray(last));
  return concat(...keep);
}

export function findAndDelete(script, pattern) {
  if (!pattern.length) return { script, count: 0 };
  const out = [];
  let count = 0, p = 0, last = 0;
  const same = (at) => { if (at + pattern.length > script.length) return false; for (let k = 0; k < pattern.length; k++) if (script[at + k] !== pattern[k]) return false; return true; };
  const next = (at) => {
    const op = script[at];
    let q = at + 1, n = -1;
    if (op >= 1 && op <= 75) n = op;
    else if (op === 76) { if (q + 1 > script.length) return -1; n = script[q]; q += 1; }
    else if (op === 77) { if (q + 2 > script.length) return -1; n = script[q] | (script[q + 1] << 8); q += 2; }
    else if (op === 78) { if (q + 4 > script.length) return -1; n = (script[q] | (script[q + 1] << 8) | (script[q + 2] << 16)) + script[q + 3] * 2 ** 24; q += 4; }
    if (n >= 0) { if (q + n > script.length) return -1; return q + n; }
    return q;
  };
  while (p < script.length) {
    out.push(script.subarray(last, p));
    while (same(p)) { p += pattern.length; count++; }
    last = p;
    const q = next(p);
    if (q < 0) { p = script.length; break; }
    p = q;
  }
  if (count === 0) return { script, count: 0 };
  out.push(script.subarray(last));
  return { script: concat(...out), count };
}

const ONE = (() => { const b = new Uint8Array(32); b[0] = 1; return b; })();

export function legacySighash(tx, index, scriptCode, hashType) {
  if (index >= tx.ins.length) return ONE.slice();
  const base = hashType & 0x1f, anyone = (hashType & SIGHASH_ANYONECANPAY) !== 0;
  if (base === SIGHASH_SINGLE && index >= tx.outs.length) return ONE.slice();
  const code = removeCodeSeparators(scriptCode);
  let ins = tx.ins.map((i, k) => ({ txid: i.txid, vout: i.vout, scriptSig: k === index ? code : new Uint8Array(0), sequence: (k !== index && (base === SIGHASH_NONE || base === SIGHASH_SINGLE)) ? 0 : i.sequence }));
  if (anyone) ins = [ins[index]];
  let outs = tx.outs;
  if (base === SIGHASH_NONE) outs = [];
  else if (base === SIGHASH_SINGLE) outs = tx.outs.slice(0, index + 1).map((o, k) => (k === index ? o : { value: -1n, script: new Uint8Array(0) }));
  const body = serializeLegacy({ version: tx.version, ins, outs, locktime: tx.locktime });
  return sha256(sha256(body, u32(hashType >>> 0)));
}

export function segwitSighash(tx, index, scriptCode, amount, hashType) {
  return sha256(sha256(segwitPreimage(tx, index, scriptCode, amount, hashType)));
}

export function segwitPreimage(tx, index, scriptCode, amount, hashType) {
  const base = hashType & 0x1f, anyone = (hashType & SIGHASH_ANYONECANPAY) !== 0;
  const zero = new Uint8Array(32);
  const dsha = (b) => sha256(sha256(b));
  const hashPrevouts = anyone ? zero : dsha(concat(...tx.ins.map((i) => concat(i.txid, u32(i.vout >>> 0)))));
  const hashSequence = anyone || base === SIGHASH_SINGLE || base === SIGHASH_NONE ? zero : dsha(concat(...tx.ins.map((i) => u32(i.sequence >>> 0))));
  const outBytes = (o) => concat(u64(o.value), varint(o.script.length), o.script);
  let hashOutputs = zero;
  if (base !== SIGHASH_SINGLE && base !== SIGHASH_NONE) hashOutputs = dsha(concat(...tx.outs.map(outBytes)));
  else if (base === SIGHASH_SINGLE && index < tx.outs.length) hashOutputs = dsha(outBytes(tx.outs[index]));
  const i = tx.ins[index];
  return concat(u32(tx.version >>> 0), hashPrevouts, hashSequence, i.txid, u32(i.vout >>> 0), varint(scriptCode.length), scriptCode, u64(amount), u32(i.sequence >>> 0), hashOutputs, u32(tx.locktime >>> 0), u32(hashType >>> 0));
}

export function serializeWitness(tx) {
  const legacy = serializeLegacy(tx);
  if (!tx.ins.some((x) => x.witness && x.witness.length)) return legacy;
  const parts = [legacy.subarray(0, 4), Uint8Array.of(0, 1), legacy.subarray(4, legacy.length - 4)];
  for (const x of tx.ins) { const w = x.witness || []; parts.push(varint(w.length)); for (const item of w) parts.push(varint(item.length), item); }
  parts.push(legacy.subarray(legacy.length - 4));
  return concat(...parts);
}
