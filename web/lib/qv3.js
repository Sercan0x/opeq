import { sha256 } from "./sha256.js";
import { sha1 } from "./sha1.js";
import { ripemd160 } from "./bitcoin.js";
import { legacySighash, findAndDelete, removeCodeSeparators, serializeLegacy } from "./legacy.js";
import { N, G, inv, twoMul, affine, liftX, bytes32, big, recover, compress } from "./ecverify.js";
import { pushOf, numEncode } from "./script.js";

const enc = new TextEncoder();
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const md = (a) => ((a % N) + N) % N;
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const hash160 = (b) => ripemd160(sha256(b));

export const KAPPA = (N + 1n) / 2n;
export const RPOINT = affine(twoMul(KAPPA, G, 0n, G));
export const R = md(RPOINT[0]);

export const OPS = { TWODUP: 0x6e, SWAP: 0x7c, ROT: 0x7b, DEPTH: 0x74, EQUALVERIFY: 0x88, DUP: 0x76, HASH160: 0xa9, CHECKSIG: 0xac, CHECKSIGVERIFY: 0xad, CHECKMULTISIGVERIFY: 0xaf, CODESEPARATOR: 0xab, PICK: 0x79, ROLL: 0x7a, MIN: 0xa3, SIZE: 0x82, SHA1: 0xa7, SHA256: 0xa8, RIPEMD160: 0xa6 };

export const LEVELS = Object.freeze({
  124: Object.freeze({ level: 124, D: [56, 56, 56, 56], t: [4, 4, 4], K: 206, N: [30, 37, 40, 43] }),
  132: Object.freeze({ level: 132, D: [55, 56, 56, 56], t: [4, 4, 4], K: 222, N: [48, 26, 26, 26] }),
  140: Object.freeze({ level: 140, D: [56, 56, 55, 55], t: [3, 4, 5], K: 230, N: [28, 29, 30, 28] }),
});
export const TEST_LEVEL = Object.freeze({ test: true, D: [58, 58, 58, 58], t: [3, 3, 3], K: 60, N: [6, 6, 6, 6] });
export const securityBits = (params) => params.D.reduce((n, D) => n + (255 - 8 * (D - 28) - 1 + 1), 0);

function derInt(v) {
  let b = bytes32(v);
  let i = 0;
  while (i < 31 && b[i] === 0) i++;
  b = b.slice(i);
  return b[0] & 0x80 ? cat(Uint8Array.of(0), b) : b;
}

export function der(r, s, hashType = 1) {
  const a = derInt(r), b = derInt(s);
  return cat(Uint8Array.of(0x30, 4 + a.length + b.length, 0x02, a.length), a, Uint8Array.of(0x02, b.length), b, Uint8Array.of(hashType));
}

export const tLength = (t) => derInt(t).length;

function scalar(seed, tag) {
  for (let ctr = 0; ; ctr++) {
    const v = md(big(sha256(enc.encode(`OPEQ Quantum v3|${tag}|${ctr}`), seed)));
    if (v === 0n) continue;
    return v > N / 2n ? N - v : v;
  }
}

function tinyDummies(count) {
  const out = [];
  for (let r = 2; r <= 127 && out.length < count; r++) {
    if (!liftX(BigInt(r), false)) continue;
    for (let s = 1; s <= 127 && out.length < count; s++) out.push(Uint8Array.of(0x30, 0x06, 0x02, 0x01, r, 0x02, 0x01, s, 0x01));
  }
  if (out.length < count) throw new Error("not enough dummy signatures");
  return out;
}

const isStrictDer = (sig) => {
  if (sig.length < 9 || sig.length > 73 || sig[0] !== 0x30 || sig[1] !== sig.length - 3) return false;
  const lr = sig[3];
  if (5 + lr >= sig.length) return false;
  const ls = sig[5 + lr];
  if (lr + ls + 7 !== sig.length || sig[2] !== 2 || !lr || (sig[4] & 0x80)) return false;
  if (lr > 1 && !sig[4] && !(sig[5] & 0x80)) return false;
  if (sig[lr + 4] !== 2 || !ls || (sig[lr + 6] & 0x80)) return false;
  if (ls > 1 && !sig[lr + 6] && !(sig[lr + 7] & 0x80)) return false;
  return true;
};

export function secrets(seed, params) {
  const lists = params.N.map((n, i) => Array.from({ length: n }, (_, j) => scalar(seed, `s|${i}|${j}`)));
  const x = Array.from({ length: params.K }, (_, e) => sha256(enc.encode(`OPEQ Quantum v3|x|${e}`), seed));
  const cosig = scalar(seed, "cosig");
  return { lists, x, cosig };
}

class Asm {
  constructor(witness) { this.st = witness.slice(); this.parts = []; this.ops = 0; this.marks = []; }
  depth(label) { const i = this.st.lastIndexOf(label); if (i < 0) throw new Error(`no ${label} on the stack`); return this.st.length - 1 - i; }
  bytes(b) { this.parts.push(b); }
  op(code, pops, push = [], keys = 0) { this.bytes(Uint8Array.of(code)); if (code > 0x60) this.ops += 1 + keys; for (let k = 0; k < pops; k++) this.st.pop(); this.st.push(...push); }
  num(n) { this.bytes(n === 0 ? Uint8Array.of(0) : n >= 1 && n <= 16 ? Uint8Array.of(0x50 + n) : pushOf(numEncode(BigInt(n)))); this.st.push("#"); }
  data(b, label) { this.bytes(pushOf(b)); this.st.push(label); }
  roll(label) { const d = this.depth(label); this.num(d); this.st.pop(); this.op(OPS.ROLL, 0); this.st.splice(this.st.length - 1 - d, 1); this.st.push(label); }
  pick(label, as) { const d = this.depth(label); this.num(d); this.st.pop(); this.op(OPS.PICK, 0, [as || label + "'"]); }
  sep() { this.marks.push(this.parts.reduce((n, p) => n + p.length, 0) + 1); this.op(OPS.CODESEPARATOR, 0); }
  script() { return cat(...this.parts); }
}

function layout(params) {
  const { t } = params;
  const W = [];
  for (let i = 3; i >= 1; i--) {
    for (let k = 0; k < t[i - 1]; k++) W.push(`P${i}.${k}`);
    for (let k = 0; k < t[i - 1]; k++) W.push(`O${i}.${k}`);
    for (let k = 0; k < t[i - 1]; k++) W.push(`X${i}.${k}`);
    W.push(`I${i}`, `S${i}`, `T${i}`, `A${i}`, `B${i}`);
  }
  W.push("I0", "T0", "B0", "S0", "A0", "cosig");
  return W;
}

function program(asm, params, pub, lists, aux, concrete) {
  const { t, D, N: Ns } = params;
  const W = asm.st.length;
  asm.op(OPS.DEPTH, 0, ["#"]); asm.num(W); asm.op(OPS.EQUALVERIFY, 2);
  asm.data(pub, "pub"); asm.op(OPS.CHECKSIGVERIFY, 2);
  const top = (...want) => { const got = asm.st.slice(-want.length); if (got.join() !== want.join()) throw new Error(`stack model: expected ${want} got ${got}`); };
  top("T0", "B0", "S0", "A0");
  asm.op(OPS.TWODUP, 0, ["S0'", "A0'"]); asm.op(OPS.CHECKSIGVERIFY, 2);
  asm.pick("T0"); asm.op(OPS.SIZE, 0, ["#"]); asm.num(D[0]); asm.op(OPS.EQUALVERIFY, 2);
  asm.pick("B0"); asm.op(OPS.CHECKSIGVERIFY, 2);
  asm.sep();
  asm.roll("T0"); top("B0", "S0", "A0", "T0");
  asm.op(OPS.SWAP, 2, ["T0", "A0"]); asm.op(OPS.CHECKSIGVERIFY, 2);
  top("B0", "S0");
  asm.op(OPS.DUP, 0, ["S0'"]); asm.op(OPS.ROT, 3, ["S0", "S0'", "B0"]); asm.op(OPS.CHECKSIGVERIFY, 2);
  top("S0");
  const gate = (i) => {
    lists[i].forEach((c, j) => asm.data(c, `L${i}.${j}`));
    asm.roll(`I${i}`); asm.num(Ns[i] - 1); asm.op(OPS.MIN, 2, ["#"]);
    const j = concrete ? concrete.choice[i] : Ns[i] - 1;
    asm.op(OPS.ROLL, 1); asm.st.splice(asm.st.lastIndexOf(`L${i}.${j}`), 1); asm.st.push(`C${i}`);
    if (i === 0) asm.roll("S0"); else asm.pick(`S${i}`);
    asm.op(OPS.SHA1, 1, ["#"]); asm.op(OPS.EQUALVERIFY, 2);
  };
  gate(0);
  for (let i = 1; i <= 3; i++) gate(i);
  asm.bytes(Uint8Array.of(0x51)); asm.st.push("floor");
  aux.forEach(({ J, C }, e) => { asm.data(J, `J${e}`); asm.data(C, `E${e}`); });
  const openOps = [[OPS.SHA256, OPS.HASH160], [OPS.HASH160], [OPS.RIPEMD160]];
  for (let i = 1; i <= 3; i++) {
    asm.num(0); asm.pick(`S${i}`, `sig${i}`);
    for (let k = 0; k < t[i - 1]; k++) {
      asm.roll(`X${i}.${k}`);
      const e = concrete ? concrete.picks[i - 1][k] : Number(asm.st[asm.st.findLastIndex((x) => /^J\d+$/.test(x))].slice(1));
      if (concrete) concrete.idx[`X${i}.${k}`] = asm.depth(`E${e}`);
      asm.op(OPS.DUP, 0, ["#"]);
      asm.op(OPS.PICK, 1, ["Ecopy"]);
      asm.roll(`O${i}.${k}`);
      for (const h of openOps[i - 1]) asm.op(h, 1, ["#"]);
      asm.op(OPS.EQUALVERIFY, 2);
      asm.op(OPS.ROLL, 1); asm.st.splice(asm.st.lastIndexOf(`J${e}`), 1); asm.st.push(`J${e}*`);
    }
    asm.pick(`T${i}`); asm.op(OPS.SIZE, 0, ["#"]); asm.num(D[i]); asm.op(OPS.EQUALVERIFY, 2);
    asm.num(t[i - 1] + 2);
    asm.pick(`A${i}`);
    for (let k = 0; k < t[i - 1]; k++) asm.roll(`P${i}.${k}`);
    asm.pick(`B${i}`);
    asm.num(t[i - 1] + 2);
    asm.op(OPS.CHECKMULTISIGVERIFY, 2 * (t[i - 1] + 2) + 3, [], t[i - 1] + 2);
  }
  for (let i = 1; i <= 3; i++) {
    asm.sep();
    asm.roll(`S${i}`); asm.roll(`B${i}`); asm.op(OPS.CHECKSIGVERIFY, 2);
    asm.roll(`T${i}`); asm.roll(`A${i}`); asm.op(i === 3 ? OPS.CHECKSIG : OPS.CHECKSIGVERIFY, 2, i === 3 ? ["ok"] : []);
  }
}

function checkParams(p) {
  if (!p || !Array.isArray(p.D) || p.D.length !== 4 || !Array.isArray(p.t) || p.t.length !== 3 || !Array.isArray(p.N) || p.N.length !== 4 || !Number.isInteger(p.K)) throw new Error("vault parameters are required: use LEVELS[124], LEVELS[132] or LEVELS[140]");
  if (p.D.some((D) => !Number.isInteger(D) || D < 40 || D > 60) || p.t.some((t) => !Number.isInteger(t) || t < 1 || t > 8) || p.N.some((n) => !Number.isInteger(n) || n < 1) || p.K < p.t.reduce((a, b) => a + b, 0)) throw new Error("bad vault parameters");
  if (!p.test && securityBits(p) < 124) throw new Error(`these parameters give ${securityBits(p)} bits; real vaults need at least 124`);
}

export function vaultSeedV3(seed, params) {
  const tag = JSON.stringify({ D: params.D, t: params.t, K: params.K, N: params.N, test: !!params.test });
  return sha256(enc.encode(`OPEQ Quantum v3 seed|${tag}`), seed);
}

function checkWindows(lists, params) {
  lists.forEach((list, i) => {
    const b = params.D[i] - 28;
    const c = list.flatMap((s) => [s, N - s]).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    for (let k = 0; k < c.length; k++) {
      const gap = k + 1 < c.length ? c[k + 1] - c[k] : N - c[k] + c[0];
      if (gap <= 1n << BigInt(8 * b + 1)) throw new Error("two committed scalars sit too close together; use another seed");
    }
  });
}

export function build(seed, params) {
  checkParams(params);
  if (!(seed instanceof Uint8Array) || seed.length !== 32) throw new Error("vault seed must be 32 bytes");
  seed = vaultSeedV3(seed, params);
  const sec = secrets(seed, params);
  checkWindows(sec.lists, params);
  const priv = sec.cosig;
  const P = affine(twoMul(priv, G, 0n, G));
  const pub = compress(P);
  const lists = sec.lists.map((l) => l.map((s) => sha1(der(R, s))));
  const dummies = tinyDummies(params.K);
  const aux = sec.x.map((x, e) => ({ J: dummies[e], C: hash160(sha256(x)) }));
  const all = [...lists.flat(), ...aux.map((a) => a.C)];
  if (new Set(all.map(hex)).size !== all.length || all.some(isStrictDer)) throw new Error("commitment collision or a commitment that parses as DER; use another seed");
  const W = layout(params);
  const asm = new Asm(W);
  program(asm, params, pub, lists, aux, null);
  const script = asm.script();
  if (script.length > 10000 || asm.ops > 201) throw new Error(`script breaks Bitcoin's limits: ${script.length} bytes, ${asm.ops} ops`);
  return { params, script, ops: asm.ops, marks: asm.marks, witnessLabels: W, lists, aux, sec, pub, priv, seed };
}

export function contexts(b) {
  const at = (m) => b.script.subarray(m);
  return { full: b.script, V: at(b.marks[0]), Y: [at(b.marks[1]), at(b.marks[2]), at(b.marks[3])] };
}

const pushJ = (J) => cat(Uint8Array.of(J.length), J);
const zOf = (tx, code) => md(big(legacySighash(tx, 0, code, 1)));

export function digests0(b, tx, cx = contexts(b)) {
  return { z1: zOf(tx, cx.full), z0: zOf(tx, cx.V) };
}

export function digest1(b, tx, picks, cx = contexts(b)) {
  let code = cx.V;
  for (const e of picks) { const r = findAndDelete(code, pushJ(b.aux[e].J)); if (r.count !== 1) throw new Error("dummy not found once"); code = r.script; }
  return zOf(tx, code);
}

export function digest0(b, tx, i, cx = contexts(b)) { return zOf(tx, cx.Y[i - 1]); }

export function hit(list, z0, z1, D) {
  const d = md(2n * (z0 - z1));
  for (let j = 0; j < list.length; j++) {
    const s = list[j];
    for (const e of [-1n, 1n]) {
      const tt = md(d + e * s);
      const t = tt > N / 2n ? N - tt : tt;
      if (t === 0n) continue;
      if (28 + tLength(t) === D) return { j, s, e, t, d };
    }
  }
  return null;
}

function keysFor(s, e, z1, z0) {
  const ri = inv(R, N);
  const A = affine(twoMul(md(e * s * ri), RPOINT, md(-z1 * ri), G));
  const B = affine(twoMul(md(-e * s * ri), RPOINT, md(-z0 * ri), G));
  if (!A || !B) return null;
  return { A: compress(A), B: compress(B) };
}

function dummyKey(J, z) {
  const r = BigInt(J[4]), s = BigInt(J[7]);
  for (const odd of [false, true]) { const Q = recover(z, r, s, odd); if (Q) return compress(Q); }
  throw new Error("dummy key not recoverable");
}

export const withNonce = (tx, nonce) => ({ ...tx, locktime: 500000000 + (nonce % 1200000000), ins: tx.ins.map((x, k) => (k === 0 ? { ...x, sequence: (0x80000000 + Math.floor(nonce / 1200000000)) >>> 0 } : x)) });

export function* subsets(pool, k) {
  const idx = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    yield idx.map((i) => pool[i]);
    let i = k - 1;
    while (i >= 0 && idx[i] === pool.length - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

export function solve(b, txTemplate, { maxNonces = 1e6, maxSubsets = 1e7, startNonce = 0 } = {}) {
  const { params } = b;
  const cx = contexts(b);
  for (let nonce = startNonce; nonce < startNonce + maxNonces; nonce++) {
    const tx = withNonce(txTemplate, nonce);
    const { z1, z0 } = digests0(b, tx, cx);
    const h0 = hit(b.sec.lists[0], z0, z1, params.D[0]);
    if (!h0) continue;
    const comps = [];
    const used = new Set();
    let failed = false;
    for (let i = 1; i <= 3 && !failed; i++) {
      const z0i = digest0(b, tx, i, cx);
      const pool = Array.from({ length: params.K }, (_, e) => e).filter((e) => !used.has(e));
      let found = null, n = 0;
      for (const X of subsets(pool, params.t[i - 1])) {
        if (n++ >= maxSubsets) break;
        const z1i = digest1(b, tx, X, cx);
        const h = hit(b.sec.lists[i], z0i, z1i, params.D[i]);
        if (h) { found = { ...h, X, z1: z1i, z0: z0i }; break; }
      }
      if (!found) { failed = true; break; }
      found.X.forEach((e) => used.add(e));
      comps.push(found);
    }
    if (failed) continue;
    return { nonce, tx, c0: { ...h0, z1, z0 }, comps };
  }
  return null;
}

const numPush = (n) => (n === 0 ? Uint8Array.of(0) : n >= 1 && n <= 16 ? Uint8Array.of(0x50 + n) : pushOf(numEncode(BigInt(n))));

export function witness(b, sol) {
  const { params } = b;
  const vals = {};
  const put = (i, h) => {
    const ks = keysFor(h.s, h.e, h.z1, h.z0);
    if (!ks) throw new Error("degenerate keys");
    vals[`S${i}`] = der(R, h.s); vals[`T${i}`] = der(R, h.t); vals[`A${i}`] = ks.A; vals[`B${i}`] = ks.B;
  };
  put(0, sol.c0);
  sol.comps.forEach((c, k) => {
    const i = k + 1;
    put(i, c);
    c.X.forEach((e, q) => { vals[`P${i}.${q}`] = dummyKey(b.aux[e].J, c.z1); vals[`O${i}.${q}`] = [b.sec.x[e], sha256(b.sec.x[e]), sha256(sha256(b.sec.x[e]))][i - 1]; });
  });
  const concrete = { choice: [sol.c0.j, ...sol.comps.map((c) => c.j)], picks: sol.comps.map((c) => c.X), idx: {} };
  const asm = new Asm(b.witnessLabels);
  program(asm, params, b.pub, b.lists, b.aux, concrete);
  if (hex(asm.script()) !== hex(b.script)) throw new Error("concrete run produced a different script");
  concrete.choice.forEach((j, i) => { vals[`I${i}`] = params.N[i] - 1 - j; });
  Object.assign(vals, concrete.idx);
  const zc = zOf(sol.tx, b.script);
  const cs = cosign(zc, b.priv);
  vals.cosig = cs;
  const items = b.witnessLabels.map((l) => {
    const v = vals[l];
    if (v === undefined) throw new Error(`no value for ${l}`);
    return typeof v === "number" ? numPush(v) : pushOf(v);
  });
  const scriptSig = cat(...items);
  return { ...sol.tx, ins: sol.tx.ins.map((x, k) => (k === 0 ? { ...x, scriptSig } : x)) };
}

function cosign(z, priv) {
  const k = md(big(sha256(enc.encode("OPEQ Quantum v3 cosig nonce"), bytes32(priv), bytes32(z))));
  const Rk = affine(twoMul(k, G, 0n, G));
  const r = md(Rk[0]);
  let s = md(inv(k, N) * (z + r * priv));
  if (s > N / 2n) s = N - s;
  return der(r, s);
}

const u32le = (v) => Uint8Array.of(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);

export function splitPreimage(tx, code) {
  const body = serializeLegacy({ ...tx, ins: [{ ...tx.ins[0], scriptSig: code }] });
  const head = 4 + 1 + 36 + pushOf(code).length - code.length;
  const prefix = body.subarray(0, head + code.length);
  const tail = cat(body.subarray(head + code.length), u32le(1));
  return { prefix, tail };
}

const scalarHex = (list) => list.map((s) => hex(bytes32(s))).join(" ");

export function job0(b, tpl, nstart, ncount) {
  const cx = contexts(b);
  const t0 = withNonce(tpl, 0);
  const full = splitPreimage(t0, removeCodeSeparators(cx.full));
  const V = splitPreimage(t0, removeCodeSeparators(cx.V));
  return `S0 ${b.params.D[0]} ${b.sec.lists[0].length} ${scalarHex(b.sec.lists[0])} ${hex(full.prefix)} ${hex(V.prefix)} ${hex(full.tail)} 0 ${full.tail.length - 8} ${nstart} ${ncount}`;
}

export function jobI(b, tx, i, used) {
  const cx = contexts(b);
  const t = b.params.t[i - 1];
  const V = removeCodeSeparators(cx.V);
  const first = cat(pushOf(b.aux[0].J), pushOf(b.aux[0].C));
  let at = -1;
  for (let p = 0; p + first.length <= V.length && at < 0; p++) { let m = true; for (let k = 0; k < first.length; k++) if (V[p + k] !== first[k]) { m = false; break; } if (m) at = p; }
  if (at < 0) throw new Error("aux table not found");
  const K = b.params.K, end = at + 31 * K;
  const shortLen = V.length - 10 * t;
  const { prefix, tail } = splitPreimage(tx, new Uint8Array(shortLen));
  const H = prefix.subarray(0, prefix.length - shortLen);
  const pool = Array.from({ length: K }, (_, e) => e).filter((e) => !used.has(e));
  return `SI ${b.params.D[i]} ${b.sec.lists[i].length} ${scalarHex(b.sec.lists[i])} ${hex(bytes32(digest0(b, tx, i, cx)))} ${hex(H)} ${hex(V.subarray(0, at))} ${hex(V.subarray(at, end))} ${hex(V.subarray(end))} ${hex(tail)} ${t} ${pool.length} ${pool.join(" ")}`;
}

export function fromPicks(b, tpl, nonce, picks) {
  const cx = contexts(b);
  const tx = withNonce(tpl, nonce);
  const { z1, z0 } = digests0(b, tx, cx);
  const h0 = hit(b.sec.lists[0], z0, z1, b.params.D[0]);
  if (!h0) throw new Error("the nonce does not solve component 0");
  const comps = picks.map((X, k) => {
    const i = k + 1, z1i = digest1(b, tx, X, cx), z0i = digest0(b, tx, i, cx);
    const h = hit(b.sec.lists[i], z0i, z1i, b.params.D[i]);
    if (!h) throw new Error(`the subset does not solve component ${i}`);
    return { ...h, X, z1: z1i, z0: z0i };
  });
  return { nonce, tx, c0: { ...h0, z1, z0 }, comps };
}
