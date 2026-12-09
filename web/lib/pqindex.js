import * as L from "./legacy.js";
import { sha256 } from "./sha256.js";
import { match, looksLike } from "./pqmatch.js";

const vi = (b, p) => {
  const f = b[p];
  if (f < 0xfd) return [f, p + 1];
  if (f === 0xfd) return [b[p + 1] | (b[p + 2] << 8), p + 3];
  if (f === 0xfe) return [(b[p + 1] | (b[p + 2] << 8) | (b[p + 3] << 16)) + b[p + 4] * 2 ** 24, p + 5];
  throw new Error("block has too many transactions");
};

export const txidOf = (tx) => L.hex(sha256(sha256(L.serializeLegacy(tx))).reverse());
export const blockHash = (raw) => L.hex(sha256(sha256(raw.subarray(0, 80))).reverse());
export const blockTime = (raw) => raw[68] | (raw[69] << 8) | (raw[70] << 16) | (raw[71] * 2 ** 24);

const dsha = (b) => sha256(sha256(b));
const cat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
function merkle(list) {
  let level = list;
  if (!level.length) throw new Error("block has no transactions");
  while (level.length > 1) {
    if (level.length % 2) level = [...level, level[level.length - 1]];
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(dsha(cat(level[i], level[i + 1])));
    level = next;
  }
  return level[0];
}

export function verifyBlock(raw) {
  if (raw.length < 81) throw new Error("block is too short");
  const h = dsha(raw.subarray(0, 80));
  const bits = raw[72] | (raw[73] << 8) | (raw[74] << 16) | (raw[75] * 2 ** 24);
  const exp = bits >>> 24, mant = BigInt(bits & 0x7fffff);
  if (bits & 0x800000 || mant === 0n || exp > 34) throw new Error("block has a bad difficulty target");
  const target = exp <= 3 ? mant >> BigInt(8 * (3 - exp)) : mant << BigInt(8 * (exp - 3));
  if (BigInt("0x" + L.hex(h.slice().reverse())) > target) throw new Error("block hash does not meet its target");
  let [n, p] = vi(raw, 80);
  const txids = [], wtxids = [];
  let segwit = false, coinbase = null;
  for (let i = 0; i < n; i++) {
    const r = L.parseTxAt(raw, p);
    const full = raw.subarray(p, r.end);
    const hasWitness = r.tx.ins.some((x) => x.witness && x.witness.length);
    if (hasWitness) segwit = true;
    txids.push(hasWitness ? dsha(L.serializeLegacy(r.tx)) : dsha(full));
    wtxids.push(i === 0 ? new Uint8Array(32) : dsha(full));
    if (i === 0) coinbase = r.tx;
    p = r.end;
  }
  if (p !== raw.length) throw new Error("trailing bytes after the block");
  if (L.hex(merkle(txids)) !== L.hex(raw.subarray(36, 68))) throw new Error("block transactions do not match its merkle root");
  if (segwit) {
    const outs = coinbase.outs.filter((o) => o.script.length >= 38 && L.hex(o.script.subarray(0, 6)) === "6a24aa21a9ed");
    const reserved = coinbase.ins[0].witness && coinbase.ins[0].witness.length === 1 ? coinbase.ins[0].witness[0] : null;
    if (!outs.length || !reserved || reserved.length !== 32) throw new Error("block has witness data but no witness commitment");
    const want = dsha(cat(merkle(wtxids), reserved));
    if (L.hex(outs[outs.length - 1].script.subarray(6, 38)) !== L.hex(want)) throw new Error("block witness data does not match its commitment");
  }
  return { hash: L.hex(h.slice().reverse()), prev: L.hex(raw.slice(4, 36).reverse()) };
}

export function* blockTxs(raw) {
  let [n, p] = vi(raw, 80);
  for (let i = 0; i < n; i++) {
    const r = L.parseTxAt(raw, p);
    p = r.end;
    yield r.tx;
  }
  if (p !== raw.length) throw new Error("trailing bytes after the block");
}

export function scanBlock(raw) {
  const locks = [], spends = [], bigInputs = [];
  let count = 0;
  for (const tx of blockTxs(raw)) {
    count++;
    let id = null;
    const idOf = () => (id ||= txidOf(tx));
    tx.ins.forEach((inp, i) => {
      const w = inp.witness;
      if (w && w.length > 2) {
        const ws = w[w.length - 1];
        if (ws.length >= 1500) {
          const t = match(ws, true);
          if (t) spends.push({ txid: idOf(), idx: i, family: t.id, prev: `${L.hex(inp.txid.slice().reverse())}:${inp.vout}`, size: ws.length, program: L.hex(sha256(ws)) });
        }
      }
      if (inp.scriptSig.length >= 500) bigInputs.push({ txid: idOf(), idx: i, prev: `${L.hex(inp.txid.slice().reverse())}:${inp.vout}` });
    });
    tx.outs.forEach((o, v) => {
      if (o.script.length < 3000) return;
      const t = match(o.script, false);
      const lk = t ? { family: t.id } : (() => { const x = looksLike(o.script); return x ? { family: x.id } : null; })();
      if (lk) locks.push({ txid: idOf(), idx: v, family: lk.family, value: String(o.value), size: o.script.length });
    });
  }
  return { count, locks, spends, bigInputs };
}
