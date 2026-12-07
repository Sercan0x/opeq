import { sha256 } from "./sha256.js";
import { ripemd160 } from "./bitcoin.js";
import { segwitSighash, serializeLegacy } from "./legacy.js";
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
  return sha256(enc.encode(`OPEQ Quantum v4 seed|${JSON.stringify({ D: params.D, N: params.N, pins: params.pins, test: !!params.test })}`), seed);
}

function checkParams(p) {
  if (!p || !Array.isArray(p.D) || !Number.isInteger(p.N) || !Number.isInteger(p.pins)) throw new Error("vault parameters are required");
  const h = p.D.length;
  if (h < 2 || h > 12 || p.pins < 0 || p.pins > h || p.D.some((D) => !Number.isInteger(D) || D < 48 || D > 60) || p.N < h + p.pins) throw new Error("bad vault parameters");
  if (!p.test && levelBits(p) < 80) throw new Error(`these parameters give ${levelBits(p).toFixed(1)} bits`);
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
  const takeFromPool = (v, tag) => {
    const label = concrete ? concrete.labelAt(asm, v) : asm.st.findLast((x) => /^C\d+$/.test(x));
    asm.st.splice(asm.st.lastIndexOf(label), 1); asm.st.push(tag || label);
    return label;
  };
  for (let l = 0; l < h; l++) {
    if (l < params.pins) {
      if (concrete) concrete.idx[`I${l}`] = concrete.depthOf(asm, `C${concrete.sel[l]}`) + 1;
      asm.pick(`I${l}`, "#");
      asm.op(OPS.ROLL, 1); takeFromPool(null, `sel${l}`);
      asm.pick(`S${l}`); asm.op(OPS.HASH160, 1, ["#"]); asm.op(OPS.EQUALVERIFY, 2);
      asm.roll(`I${l}`);
      if (l > 0) { asm.num(l); asm.op(OPS.ADD, 2, ["#"]); }
      asm.op(OPS.ROLL, 1); if (concrete) concrete.checkPin(asm, l); takeFromPool(null, `pin${l}`);
      asm.roll(`G${l}`); asm.op(OPS.RIPEMD160, 1, ["#"]); asm.op(OPS.EQUALVERIFY, 2);
    } else {
      if (concrete) concrete.idx[`I${l}`] = concrete.depthOf(asm, `C${concrete.sel[l]}`) - 0;
      asm.roll(`I${l}`);
      asm.op(OPS.ROLL, 1); takeFromPool(null, `sel${l}`);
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
  const scalars = Array.from({ length: params.N }, (_, j) => scalar(s, `s|${j}`));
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
