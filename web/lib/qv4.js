import { sha256 } from "./sha256.js";
import { ripemd160 } from "./bitcoin.js";
import { segwitSighash, segwitPreimage, serializeLegacy, serializeWitness } from "./legacy.js";
import { N, G, inv, twoMul, affine, bytes32, big, compress } from "./ecverify.js";
import { pushOf, numEncode } from "./script.js";
import { R, RPOINT, der, tLength } from "./qv3.js";

const enc = new TextEncoder();
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const md = (a) => ((a % N) + N) % N;
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const hash160 = (b) => ripemd160(sha256(b));

export const OPS = { TWODROP: 0x6d, OVER: 0x78, PICK: 0x79, ROLL: 0x7a, SIZE: 0x82, EQUALVERIFY: 0x88, ADD: 0x93, RIPEMD160: 0xa6, HASH160: 0xa9, CODESEPARATOR: 0xab, CHECKSIG: 0xac, CHECKSIGVERIFY: 0xad };

export const ESPRESSO_88 = Object.freeze({ D: [55, 59, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4 });
export const LEVELS = Object.freeze({
  88: ESPRESSO_88,
  96: Object.freeze({ D: [55, 58, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4 }),
});
export const TEST_LEVEL = Object.freeze({ D: [58, 59, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4, test: true });
export const CELL_LEVELS = Object.freeze({
  88: Object.freeze({ ...ESPRESSO_88, cells: true }),
  96: Object.freeze({ D: [55, 58, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4, cells: true }),
});
export const CELL_TEST_LEVEL = Object.freeze({ ...TEST_LEVEL, cells: true });
export const WITHDRAW_VBYTES = 1100;
export const vbytes = (tx) => { const base = serializeLegacy(tx).length, total = serializeWitness(tx).length; return Math.ceil((base * 3 + total) / 4); };

export const levelBits = (p) => {
  const h = p.D.length, free = h - p.pins;
  let fact = 0; for (let k = 2; k <= free; k++) fact += Math.log2(k);
  return p.D.reduce((n, D) => n + (255 - 8 * (D - 28)), 0) - fact;
};

function scalar(seed, tag) {
  for (let ctr = 0; ; ctr++) {
    const v = md(big(sha256(enc.encode(`OPEQ Quantum v4|${tag}|${ctr}`), seed)));
    if (v === 0n) continue;
    return v > N / 2n ? N - v : v;
  }
}

export function vaultSeedV4(seed, params) {
  const id = { D: params.D, N: params.N, pins: params.pins, test: !!params.test };
  if (params.cells) id.cells = true;
  return sha256(enc.encode(`OPEQ Quantum v4 seed|${JSON.stringify(id)}`), seed);
}

const windowOf = (D) => { const b = D - 28; return [1n << BigInt(8 * b - 9), (1n << BigInt(8 * b - 1)) - 1n]; };

function below(s, tag, m) {
  const bits = m.toString(2).length, mask = (1n << BigInt(bits)) - 1n;
  for (let ctr = 0; ; ctr++) {
    const v = big(sha256(enc.encode(`OPEQ Quantum v4 cells|${tag}|${ctr}`), s)) & mask;
    if (v < m) return v;
  }
}

export function checkWindows(scalars, params) {
  const L = windowOf(Math.max(...params.D))[1];
  for (const x of scalars) if (x <= L || x > (N - 1n) / 2n) throw new Error("a cell scalar is out of range");
  const signed = scalars.flatMap((x) => [x, N - x]).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (let k = 0; k < signed.length; k++) {
    const a = signed[k], b = k + 1 < signed.length ? signed[k + 1] : signed[0] + N;
    if (b - a <= 2n * L) throw new Error("two acceptance windows overlap");
  }
}

function cellScalars(s, params) {
  const n = params.N, L = windowOf(Math.max(...params.D))[1];
  const lo = L + 1n, hi = (N - 1n) / 2n - L, width = (hi - lo + 1n) / BigInt(n), spread = width - 2n * L - 1n;
  if (spread < 1n << 200n) throw new Error("cells are too narrow for these lengths");
  const cells = Array.from({ length: n }, (_, j) => j);
  for (let k = n - 1; k > 0; k--) { const r = Number(below(s, `order|${k}`, BigInt(k + 1))); [cells[k], cells[r]] = [cells[r], cells[k]]; }
  const out = cells.map((c, j) => lo + BigInt(c) * width + below(s, `s|${j}`, spread));
  checkWindows(out, params);
  return out;
}

function checkParams(p) {
  if (!p || !Array.isArray(p.D) || !Number.isInteger(p.N) || !Number.isInteger(p.pins)) throw new Error("vault parameters are required");
  const h = p.D.length;
  if (h < 2 || h > 12 || p.pins < 0 || p.pins > h || p.D.some((D) => !Number.isInteger(D) || D < 48 || D > 60) || p.N < h + p.pins) throw new Error("bad vault parameters");
  if (!p.test && levelBits(p) < 80) throw new Error(`these parameters give ${levelBits(p).toFixed(1)} bits`);
  if (!spendable(p)) throw new Error("these parameters give no spend: no choice of openings meets the pins and the arrangement cutoff");
}

function spendable(p) {
  const h = p.D.length;
  let seed = 0x9e3779b9;
  const next = (m) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % m; };
  for (let t = 0; t < 2000; t++) {
    const picked = [];
    while (picked.length < h) { const j = next(p.N); if (!picked.includes(j)) picked.push(j); }
    if (assign(p, picked.map((j) => [{ j }]), p.N)) return true;
  }
  return false;
}

class Asm {
  constructor(witness) { this.st = witness.slice(); this.parts = []; this.ops = 0; this.marks = []; this.log = []; }
  depth(label) { const i = this.st.lastIndexOf(label); if (i < 0) throw new Error(`no ${label} on the stack`); return this.st.length - 1 - i; }
  bytes(b) { this.parts.push(b); }
  op(code, pops, push = []) { this.bytes(Uint8Array.of(code)); if (code > 0x60) this.ops++; for (let k = 0; k < pops; k++) this.st.pop(); this.st.push(...push); }
  num(n) { this.bytes(n === 0 ? Uint8Array.of(0) : n >= 1 && n <= 16 ? Uint8Array.of(0x50 + n) : pushOf(numEncode(BigInt(n)))); this.st.push("#"); }
  data(b, label) { this.bytes(pushOf(b)); this.st.push(label); }
  roll(label) { const d = this.depth(label); this.num(d); this.st.pop(); this.op(OPS.ROLL, 0); this.st.splice(this.st.length - 1 - d, 1); this.st.push(label); }
  pick(label, as) { const d = this.depth(label); this.num(d); this.st.pop(); this.op(OPS.PICK, 0, [as || label + "'"]); }
  sep() { this.marks.push(this.parts.reduce((n, p) => n + p.length, 0) + 1); this.op(OPS.CODESEPARATOR, 0); }
  script() { return cat(...this.parts); }
}

function layout(params) {
  const h = params.D.length, W = ["cosig"];
  for (let l = h - 1; l >= 0; l--) {
    if (l < params.pins) W.push(`G${l}`);
    W.push(`T${l}`, `A${l}`, `S${l}`, `B${l}`, `I${l}`);
  }
  return W;
}

function program(asm, params, pool, pub, concrete) {
  const h = params.D.length;
  pool.forEach((c, j) => asm.data(c, `C${j}`));
  const take = (label, tag) => { asm.st.splice(asm.st.lastIndexOf(label), 1); asm.st.push(tag); };
  const selLabel = (l) => (concrete ? `C${concrete.sel[l]}` : asm.st.findLast((x) => /^C\d+$/.test(x)));
  for (let l = 0; l < h; l++) {
    if (l < params.pins) {
      const sl = selLabel(l), v = asm.depth(sl);
      if (concrete) concrete.idx[`I${l}`] = v;
      asm.pick(`I${l}`, "#");
      asm.op(OPS.ROLL, 1); take(sl, `sel${l}`);
      asm.pick(`S${l}`); asm.op(OPS.HASH160, 1, ["#"]); asm.op(OPS.EQUALVERIFY, 2);
      asm.roll(`I${l}`);
      if (l > 0) { asm.num(l); asm.op(OPS.ADD, 2, ["#"]); }
      asm.op(OPS.ROLL, 1);
      const nb = asm.st[asm.st.length - 1 - (v + l)];
      if (!/^C\d+$/.test(nb || "")) throw new Error(`pin ${l} would reach outside the pool`);
      if (concrete) concrete.pin[l] = Number(nb.slice(1));
      take(nb, `pin${l}`);
      asm.roll(`G${l}`); asm.op(OPS.RIPEMD160, 1, ["#"]); asm.op(OPS.EQUALVERIFY, 2);
    } else {
      const sl = selLabel(l), v = asm.depth(sl);
      if (concrete) concrete.idx[`I${l}`] = v;
      asm.roll(`I${l}`);
      asm.op(OPS.ROLL, 1); take(sl, `sel${l}`);
      asm.pick(`S${l}`); asm.op(OPS.HASH160, 1, ["#"]); asm.op(OPS.EQUALVERIFY, 2);
    }
  }
  const left = params.N - h - params.pins;
  if (left % 2) throw new Error("pool leftovers must be even");
  for (let k = 0; k < left / 2; k++) { if (!/^C\d+$/.test(asm.st[asm.st.length - 1]) || !/^C\d+$/.test(asm.st[asm.st.length - 2])) throw new Error("cleanup would drop a witness item"); asm.op(OPS.TWODROP, 2); }
  for (let l = 0; l < h; l++) {
    const want = [`T${l}`, `A${l}`, `S${l}`, `B${l}`];
    if (asm.st.slice(-4).join() !== want.join()) throw new Error(`stack model: position ${l} group is not on top (${asm.st.slice(-6)})`);
    asm.op(OPS.OVER, 0, [`S${l}'`]); asm.num(3); asm.st.pop(); asm.op(OPS.PICK, 0, [`A${l}'`]); asm.op(OPS.CHECKSIGVERIFY, 2);
    asm.num(3); asm.st.pop(); asm.op(OPS.PICK, 0, [`T${l}'`]); asm.op(OPS.SIZE, 0, ["#"]); asm.num(params.D[l]); asm.op(OPS.EQUALVERIFY, 2);
    asm.op(OPS.OVER, 0, [`B${l}'`]); asm.op(OPS.CHECKSIGVERIFY, 2);
    asm.sep();
    asm.op(OPS.CHECKSIGVERIFY, 2);
    asm.op(OPS.CHECKSIGVERIFY, 2);
  }
  asm.data(pub, "pub"); asm.op(OPS.CHECKSIG, 2, ["ok"]);
}

export function build(seed, params) {
  checkParams(params);
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new Error("vault seed must be 32 bytes");
  const s = vaultSeedV4(seed, params);
  const scalars = params.cells ? cellScalars(s, params) : Array.from({ length: params.N }, (_, j) => scalar(s, `s|${j}`));
  const openings = scalars.map((x) => der(R, x));
  const pool = openings.map(hash160);
  if (new Set(pool.map(hex)).size !== pool.length) throw new Error("commitment collision; use another seed");
  const priv = scalar(s, "cosig");
  const pub = compress(affine(twoMul(priv, G, 0n, G)));
  const W = layout(params);
  const asm = new Asm(W);
  program(asm, params, pool, pub, null);
  const script = asm.script();
  if (script.length > 3600 || asm.ops > 201) throw new Error(`witness script breaks the limits: ${script.length} bytes, ${asm.ops} ops`);
  return { params, script, ops: asm.ops, marks: asm.marks, witnessLabels: W, pool, scalars, openings, priv, pub };
}

export function contexts(b) {
  return [b.script, ...b.marks.map((m) => b.script.subarray(m))];
}

export const withNonce = (tx, nonce) => ({ ...tx, locktime: 500000000 + (nonce % 536870912), ins: tx.ins.map((x, k) => (k === 0 ? { ...x, sequence: (0x80000000 + Math.floor(nonce / 536870912)) >>> 0 } : x)) });

export function digests(b, tx, amount, cx = contexts(b)) {
  return cx.map((code) => md(big(segwitSighash(tx, 0, code, amount, 1))));
}

function hits(scalars, z0, z1, D) {
  const d = md(2n * (z0 - z1)), out = [];
  scalars.forEach((s, j) => {
    for (const e of [-1n, 1n]) {
      const tt = md(d + e * s), t = tt > N / 2n ? N - tt : tt;
      if (t !== 0n && 28 + tLength(t) === D) { out.push({ j, s, e, t }); break; }
    }
  });
  return out;
}

export function arrangements(n, h, k, gates, tags) {
  const tagSet = new Set(tags), memo = new Map();
  let fact = 1; for (let x = 2; x <= h - k; x++) fact *= x;
  const go = (used, shown) => {
    const i = used.length;
    if (i === k) return fact;
    const key = `${[...used].sort((a, b) => a - b)}|${[...shown].sort((a, b) => a - b)}`;
    if (memo.has(key)) return memo.get(key);
    const gone = new Set([...used, ...shown]);
    let total = 0;
    for (const g of gates) {
      if (used.includes(g)) continue;
      let at = g + 1, skip = i;
      while (at < n && (gone.has(at) || skip)) { if (!gone.has(at)) skip--; at++; }
      if (at < n && tagSet.has(at) && !shown.includes(at)) total += go([...used, g], [...shown, at]);
    }
    memo.set(key, total);
    return total;
  };
  return go([], []);
}

export const cutoff = (params) => { let f = 1; for (let x = 2; x <= params.D.length - params.pins; x++) f *= x; return f; };

export function leftFor(params, sel, pin) {
  const n = params.N, place = (j) => n - 1 - j;
  return arrangements(n, params.D.length, params.pins, sel.map((c) => place(typeof c === "number" ? c : c.j)), pin.slice(0, params.pins).map(place));
}

function assign(params, cand, poolSize) {
  const h = params.D.length;
  const remaining = Array.from({ length: poolSize }, (_, j) => j);
  const sel = [], pin = [];
  const go = (l) => {
    if (l === h) return leftFor(params, sel, pin) <= cutoff(params);
    for (const c of cand[l]) {
      const at = remaining.indexOf(c.j);
      if (at < 0) continue;
      let nbAt = -1;
      if (l < params.pins) { nbAt = at - (l + 1); if (nbAt < 0) continue; }
      const nb = nbAt >= 0 ? remaining[nbAt] : -1;
      const saved = remaining.slice();
      remaining.splice(at, 1);
      if (nb >= 0) remaining.splice(remaining.indexOf(nb), 1);
      sel[l] = c; pin[l] = nb;
      if (go(l + 1)) return true;
      remaining.splice(0, remaining.length, ...saved);
    }
    return false;
  };
  return go(0) ? { sel: sel.slice(), pin: pin.slice() } : null;
}

export function solve(b, tpl, amount, { maxNonces = 1e6, startNonce = 0 } = {}) {
  const cx = contexts(b), { params } = b, h = params.D.length;
  for (let n = startNonce; n < startNonce + maxNonces; n++) {
    const tx = withNonce(tpl, n);
    const z = digests(b, tx, amount, cx);
    const cand = [];
    let ok = true;
    for (let l = 0; l < h && ok; l++) { cand[l] = hits(b.scalars, z[l + 1], z[l], params.D[l]); if (!cand[l].length) ok = false; }
    if (!ok) continue;
    const a = assign(params, cand, params.N);
    if (a) return { nonce: n, tx, z, ...a };
  }
  return null;
}

function keysFor(s, e, z1, z0) {
  const ri = inv(R, N);
  const A = affine(twoMul(md(e * s * ri), RPOINT, md(-z1 * ri), G));
  const B = affine(twoMul(md(-e * s * ri), RPOINT, md(-z0 * ri), G));
  if (!A || !B) throw new Error("degenerate keys");
  return { A: compress(A), B: compress(B) };
}

function cosign(z, priv) {
  const k = md(big(sha256(enc.encode("OPEQ Quantum v4 cosig nonce"), bytes32(priv), bytes32(z))));
  const Rk = affine(twoMul(k, G, 0n, G));
  const r = md(Rk[0]);
  let s = md(inv(k, N) * (z + r * priv));
  if (s > N / 2n) s = N - s;
  return der(r, s);
}

export function witness(b, sol) {
  const { params } = b, h = params.D.length, vals = {};
  for (let l = 0; l < h; l++) {
    const c = sol.sel[l];
    const ks = keysFor(c.s, c.e, sol.z[l], sol.z[l + 1]);
    vals[`S${l}`] = b.openings[c.j]; vals[`T${l}`] = der(R, c.t); vals[`A${l}`] = ks.A; vals[`B${l}`] = ks.B;
    if (l < params.pins) vals[`G${l}`] = sha256(b.openings[sol.pin[l]]);
  }
  const concrete = { sel: sol.sel.map((c) => c.j), idx: {}, pin: [] };
  const asm = new Asm(b.witnessLabels);
  program(asm, params, b.pool, b.pub, concrete);
  if (hex(asm.script()) !== hex(b.script)) throw new Error("concrete run produced a different script");
  concrete.pin.forEach((k, l) => { if (k !== sol.pin[l]) throw new Error(`pin ${l} lands on ${k}, the solver expected ${sol.pin[l]}`); });
  const left = leftFor(params, sol.sel, sol.pin);
  if (left > cutoff(params)) throw new Error(`this solution leaves a forger ${left} arrangements, more than the cutoff of ${cutoff(params)}`);
  for (const [k, v] of Object.entries(concrete.idx)) vals[k] = numEncode(BigInt(v));
  vals.cosig = cosign(sol.z[h], b.priv);
  const items = b.witnessLabels.map((l) => { const v = vals[l]; if (v === undefined) throw new Error(`no value for ${l}`); return v; });
  return { ...sol.tx, ins: sol.tx.ins.map((x, k) => (k === 0 ? { ...x, witness: [...items, b.script] } : x)) };
}

export const p2wsh = (b) => Uint8Array.from([0, 32, ...sha256(b.script)]);

export function jobV4(b, tpl, amount, seqIndex, nstart, ncount) {
  const cx = contexts(b), tx = withNonce(tpl, seqIndex * 536870912);
  const prefixes = cx.map((code) => {
    const full = segwitPreimage(tx, 0, code, amount, 1);
    return hex(full.subarray(0, full.length - 8));
  });
  const scal = b.scalars.map((s) => hex(bytes32(s))).join(" ");
  return `V4 ${b.params.D.length} ${b.params.D.join(" ")} ${b.scalars.length} ${scal} ${prefixes.join(" ")} ${nstart} ${ncount}`;
}

export function fromNonce(b, tpl, amount, nonce) {
  const { params } = b, h = params.D.length;
  const tx = withNonce(tpl, nonce), z = digests(b, tx, amount);
  const cand = [];
  for (let l = 0; l < h; l++) { cand[l] = hits(b.scalars, z[l + 1], z[l], params.D[l]); if (!cand[l].length) return null; }
  const a = assign(params, cand, params.N);
  return a ? { nonce, tx, z, ...a } : null;
}

export const fromCandidates = (params, cand) => assign(params, cand, params.N);
export const hitsAt = (b, z, l) => hits(b.scalars, z[l + 1], z[l], b.params.D[l]);

export function leftOfTx(b, tx) {
  const { params } = b, h = params.D.length, items = tx.ins[0].witness, at = {};
  b.witnessLabels.forEach((label, i) => { at[label] = items[i]; });
  const openHex = b.openings.map(hex), tagHex = b.openings.map((o) => hex(sha256(o)));
  const sel = [], pin = [];
  for (let l = 0; l < h; l++) {
    const j = openHex.indexOf(hex(at[`S${l}`] || new Uint8Array(0)));
    if (j < 0) throw new Error(`position ${l} does not open a commitment of this vault`);
    sel.push(j);
    if (l < params.pins) {
      const k = tagHex.indexOf(hex(at[`G${l}`] || new Uint8Array(0)));
      if (k < 0) throw new Error(`pin ${l} does not show a tag of this vault`);
      pin.push(k);
    }
  }
  return leftFor(params, sel, pin);
}
