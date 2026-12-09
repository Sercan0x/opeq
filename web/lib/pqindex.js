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
          if (t) spends.push({ txid: idOf(), idx: i, family: t.id, prev: `${L.hex(inp.txid.slice().reverse())}:${inp.vout}`, size: ws.length });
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
