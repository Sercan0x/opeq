import { sha256 } from "./sha256.js";
import { publicKey, sign, toBig, toBytes32 } from "./secp256k1.js";
import { toWords } from "./mnemonic.js";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const enc = new TextEncoder();

export const NETWORKS = {
  main: { hrp: "bc", coin: 0, p2pkh: 0x00, p2sh: 0x05, api: ["https://mempool.space/api", "https://blockstream.info/api"] },
  signet: { hrp: "tb", coin: 1, p2pkh: 0x6f, p2sh: 0xc4, api: ["https://mempool.space/signet/api", "https://blockstream.info/signet/api"], test: true },
};
export const GAP = [10, 5];
export const DUST = 294n;
export const MAX_FEE_RATE = 500;
export const TEST_MAX_FEE_RATE = 25;
export function dustFor(script) {
  if (script[0] === 0x76) return 546n;
  if (script[0] === 0xa9) return 540n;
  if (script[0] === 0 && script.length === 22) return 294n;
  return 330n;
}
export const SEQUENCE = 0xfffffffd;

const RL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8, 3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2, 4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13];
const RR = [5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2, 15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14, 12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11];
const SL = [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12, 11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12, 9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6];
const SR = [8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11, 9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8, 8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11];
const KL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
const KR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];
const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
function f(j, x, y, z) {
  if (j < 16) return x ^ y ^ z;
  if (j < 32) return (x & y) | (~x & z);
  if (j < 48) return (x | ~y) ^ z;
  if (j < 64) return (x & z) | (y & ~z);
  return x ^ (y | ~z);
}

export function ripemd160(msg) {
  const ml = msg.length, padded = new Uint8Array(((ml + 8) >> 6) * 64 + 64);
  padded.set(msg);
  padded[ml] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, (ml * 8) >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor((ml * 8) / 2 ** 32), true);
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  for (let off = 0; off < padded.length; off += 64) {
    const x = [];
    for (let i = 0; i < 16; i++) x.push(dv.getUint32(off + 4 * i, true));
    let [al, bl, cl, dl, el] = h, [ar, br, cr, dr, er] = h;
    for (let j = 0; j < 80; j++) {
      const r = j >> 4;
      let t = (rotl((al + f(j, bl, cl, dl) + x[RL[j]] + KL[r]) >>> 0, SL[j]) + el) >>> 0;
      [al, el, dl, cl, bl] = [el, dl, rotl(cl, 10), bl, t];
      t = (rotl((ar + f(79 - j, br, cr, dr) + x[RR[j]] + KR[r]) >>> 0, SR[j]) + er) >>> 0;
      [ar, er, dr, cr, br] = [er, dr, rotl(cr, 10), br, t];
    }
    const t = (h[1] + cl + dr) >>> 0;
    h = [t, (h[2] + dl + er) >>> 0, (h[3] + el + ar) >>> 0, (h[4] + al + br) >>> 0, (h[0] + bl + cr) >>> 0];
  }
  const out = new Uint8Array(20), ov = new DataView(out.buffer);
  h.forEach((v, i) => ov.setUint32(4 * i, v, true));
  return out;
}

export const hash160 = (b) => ripemd160(sha256(b));
export const dsha = (...p) => sha256(sha256(...p));
const concat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
export const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const unhex = (s) => { if (!/^([0-9a-f]{2})*$/i.test(s)) throw new Error("bad hex"); return Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16)); };

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(v) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let c = 1;
  for (const x of v) { const b = c >> 25; c = ((c & 0x1ffffff) << 5) ^ x; for (let i = 0; i < 5; i++) if ((b >> i) & 1) c ^= G[i]; }
  return c;
}
const hrpExpand = (h) => [...[...h].map((c) => c.charCodeAt(0) >> 5), 0, ...[...h].map((c) => c.charCodeAt(0) & 31)];
function convert(data, from, to, pad) {
  let acc = 0, bits = 0;
  const out = [], max = (1 << to) - 1;
  for (const v of data) {
    if (v < 0 || v >> from) throw new Error("bad data");
    acc = (acc << from) | v; bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & max); }
  }
  if (pad) { if (bits) out.push((acc << (to - bits)) & max); }
  else if (bits >= from || ((acc << (to - bits)) & max)) throw new Error("bad padding");
  return out;
}

export function segwitEncode(hrp, version, program) {
  const data = [version, ...convert(program, 8, 5, true)];
  const C = version === 0 ? 1 : 0x2bc830a3;
  const mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ C;
  const check = [0, 1, 2, 3, 4, 5].map((i) => (mod >> (5 * (5 - i))) & 31);
  return hrp + "1" + [...data, ...check].map((d) => CHARSET[d]).join("");
}

export function segwitDecode(hrp, addr) {
  if (addr.length > 90 || (addr !== addr.toLowerCase() && addr !== addr.toUpperCase())) throw new Error("bad address");
  const a = addr.toLowerCase(), pos = a.lastIndexOf("1");
  if (pos < 1 || a.slice(0, pos) !== hrp || a.length - pos < 7) throw new Error("bad address");
  const data = [...a.slice(pos + 1)].map((c) => CHARSET.indexOf(c));
  if (data.includes(-1)) throw new Error("bad address");
  const res = polymod([...hrpExpand(hrp), ...data]);
  const version = data[0];
  if (version > 16 || res !== (version === 0 ? 1 : 0x2bc830a3)) throw new Error("bad address checksum");
  const program = Uint8Array.from(convert(data.slice(1, -6), 5, 8, false));
  if (program.length < 2 || program.length > 40 || (version === 0 && program.length !== 20 && program.length !== 32)) throw new Error("bad address");
  return { version, program };
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58check(s) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{25,40}$/.test(s)) throw new Error("bad address");
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 0xffn)); n >>= 8n; }
  for (const c of s) { if (c !== "1") break; bytes.unshift(0); }
  const b = Uint8Array.from(bytes);
  if (b.length !== 25 || hex(dsha(b.slice(0, 21)).slice(0, 4)) !== hex(b.slice(21))) throw new Error("bad address checksum");
  return b;
}

export function outputScript(addr, net) {
  const n = NETWORKS[net];
  if (typeof addr !== "string") throw new Error("that is not a Bitcoin address");
  if (addr.toLowerCase().startsWith(n.hrp + "1")) {
    const { version, program } = segwitDecode(n.hrp, addr);
    if (!((version === 0 && (program.length === 20 || program.length === 32)) || (version === 1 && program.length === 32))) throw new Error("this kind of Bitcoin address is not supported, because coins sent to it may be spendable by anyone");
    return concat(Uint8Array.of(version ? 0x50 + version : 0, program.length), program);
  }
  const b = b58check(addr);
  if (b[0] === n.p2pkh) return concat(Uint8Array.of(0x76, 0xa9, 20), b.slice(1, 21), Uint8Array.of(0x88, 0xac));
  if (b[0] === n.p2sh) return concat(Uint8Array.of(0xa9, 20), b.slice(1, 21), Uint8Array.of(0x87));
  throw new Error("that is not a Bitcoin address for this network");
}

export function outputVbytes(script) {
  return 8 + (script.length < 253 ? 1 : script.length <= 0xffff ? 3 : 5) + script.length;
}

export async function bip39Seed(words, passphrase = "") {
  const key = await crypto.subtle.importKey("raw", enc.encode(words.normalize("NFKD")), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-512", salt: enc.encode("mnemonic" + passphrase.normalize("NFKD")), iterations: 2048 }, key, 512));
}

async function hmac512(key, data) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

export async function masterNode(seed) {
  const I = await hmac512(enc.encode("Bitcoin seed"), seed);
  const k = toBig(I.slice(0, 32));
  if (k === 0n || k >= N) throw new Error("invalid master key");
  return { key: k, chain: I.slice(32) };
}

export async function hardened(node, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 0x80000000) throw new Error("bad index");
  const data = concat(Uint8Array.of(0), toBytes32(node.key), Uint8Array.of(...[24, 16, 8, 0].map((s) => (((index | 0x80000000) >>> s) & 0xff))));
  const I = await hmac512(node.chain, data);
  const il = toBig(I.slice(0, 32));
  if (il >= N) throw new Error("invalid child key");
  const key = (il + node.key) % N;
  if (key === 0n) throw new Error("invalid child key");
  return { key, chain: I.slice(32) };
}

export function compressed(priv) {
  const [x, y] = publicKey(priv);
  return concat(Uint8Array.of(y & 1n ? 3 : 2), toBytes32(x));
}

function der(r, s) {
  const int = (v) => { let b = toBytes32(v); let i = 0; while (i < 31 && b[i] === 0) i++; b = b.slice(i); return b[0] & 0x80 ? concat(Uint8Array.of(0), b) : b; };
  const R = int(r), S = int(s);
  return concat(Uint8Array.of(0x30, R.length + S.length + 4, 2, R.length), R, Uint8Array.of(2, S.length), S);
}

const u32 = (v) => Uint8Array.of(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
const u64 = (v) => { const b = new Uint8Array(8); let x = BigInt(v); for (let i = 0; i < 8; i++) { b[i] = Number(x & 0xffn); x >>= 8n; } return b; };
function varint(n) {
  if (n < 0xfd) return Uint8Array.of(n);
  if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
  return concat(Uint8Array.of(0xfe), u32(n));
}
const txidBytes = (txid) => unhex(txid).reverse();

export function sighash(tx, index, pubkeyHash, value) {
  const outs = tx.outputs.map((o) => concat(u64(o.value), varint(o.script.length), o.script));
  const hashPrevouts = dsha(...tx.inputs.map((i) => concat(txidBytes(i.txid), u32(i.vout))));
  const hashSequence = dsha(...tx.inputs.map((i) => u32(i.sequence)));
  const hashOutputs = dsha(...outs);
  const i = tx.inputs[index];
  const scriptCode = concat(Uint8Array.of(0x19, 0x76, 0xa9, 0x14), pubkeyHash, Uint8Array.of(0x88, 0xac));
  return dsha(concat(u32(tx.version), hashPrevouts, hashSequence, txidBytes(i.txid), u32(i.vout), scriptCode, u64(value), u32(i.sequence), hashOutputs, u32(tx.locktime), u32(1)));
}

export function unsignedTxid(inputs, outputs) {
  const outs = outputs.map((o) => concat(u64(o.value), varint(o.script.length), o.script));
  const ins = inputs.map((i) => concat(txidBytes(i.txid), u32(i.vout), Uint8Array.of(0), u32(SEQUENCE)));
  return hex(dsha(concat(u32(2), varint(ins.length), ...ins, varint(outs.length), ...outs, u32(0))).reverse());
}

export function signTx(inputs, outputs) {
  if (!inputs.length || !outputs.length) throw new Error("a transaction needs inputs and outputs");
  const tx = { version: 2, locktime: 0, inputs: inputs.map((i) => ({ txid: i.txid, vout: i.vout, sequence: SEQUENCE })), outputs };
  const outs = outputs.map((o) => concat(u64(o.value), varint(o.script.length), o.script));
  const witnesses = inputs.map((i, n) => {
    const pub = compressed(i.key);
    const { r, s } = sign(sighash(tx, n, hash160(pub), i.value), i.key);
    const sig = concat(der(r, s), Uint8Array.of(1));
    return concat(Uint8Array.of(2), varint(sig.length), sig, varint(pub.length), pub);
  });
  const ins = inputs.map((i) => concat(txidBytes(i.txid), u32(i.vout), Uint8Array.of(0), u32(SEQUENCE)));
  const raw = concat(u32(2), Uint8Array.of(0, 1), varint(ins.length), ...ins, varint(outs.length), ...outs, ...witnesses, u32(0));
  const stripped = concat(u32(2), varint(ins.length), ...ins, varint(outs.length), ...outs, u32(0));
  const weight = stripped.length * 3 + raw.length;
  return { hex: hex(raw), txid: hex(dsha(stripped).reverse()), vsize: Math.ceil(weight / 4) };
}

function readTx(bytes) {
  let p = 0;
  const rd = (n) => { if (p + n > bytes.length) throw new Error("truncated transaction"); const out = bytes.subarray(p, p + n); p += n; return out; };
  const vi = () => {
    const f = rd(1)[0];
    if (f < 0xfd) return f;
    if (f === 0xfd) { const x = rd(2); return x[0] | (x[1] << 8); }
    if (f === 0xfe) { const x = rd(4); return (x[0] | (x[1] << 8) | (x[2] << 16)) + x[3] * 2 ** 24; }
    throw new Error("transaction too large");
  };
  const version = rd(4);
  let segwit = false;
  if (bytes[p] === 0 && bytes[p + 1] === 1) { segwit = true; p += 2; }
  const start = p;
  const nin = vi();
  if (!nin) throw new Error("transaction without inputs");
  for (let i = 0; i < nin; i++) { rd(36); rd(vi()); rd(4); }
  const nout = vi();
  const outs = [];
  for (let i = 0; i < nout; i++) {
    const v = rd(8);
    let value = 0n;
    for (let k = 7; k >= 0; k--) value = (value << 8n) | BigInt(v[k]);
    outs.push({ value, script: rd(vi()).slice() });
  }
  const end = p;
  if (segwit) for (let i = 0; i < nin; i++) { const n = vi(); for (let k = 0; k < n; k++) rd(vi()); }
  const lock = rd(4);
  if (p !== bytes.length) throw new Error("trailing bytes after the transaction");
  return { txid: hex(dsha(concat(version, bytes.subarray(start, end), lock)).reverse()), outs };
}
export { readTx, concat, der, varint, u32, u64, txidBytes };

const scrub = (t) => String(t).replace(/(https?:\/\/|www\.)\S*/gi, "[link removed]").slice(0, 200);

async function capped(r, max) {
  const len = Number(r.headers && r.headers.get ? r.headers.get("content-length") : NaN);
  if (Number.isFinite(len) && len > max) throw new Error("the Bitcoin network service answered too much");
  if (!r.body || !r.body.getReader) {
    const t = typeof r.text === "function" ? await r.text() : JSON.stringify(await r.json());
    if (t.length > max) throw new Error("the Bitcoin network service answered too much");
    return t;
  }
  const rd = r.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > max) { rd.cancel().catch(() => {}); throw new Error("the Bitcoin network service answered too much"); }
    parts.push(value);
  }
  return new TextDecoder().decode(concat(...parts));
}

export class Esplora {
  constructor(base, pace = 300) {
    this.base = base.replace(/\/$/, "");
    this.pace = pace;
  }
  async raw(path) {
    let last = "could not reach the Bitcoin network service", down = false;
    for (let attempt = 0; attempt < 4; attempt++) {
      let r = null;
      try { r = await fetch(this.base + path, { redirect: "error", signal: AbortSignal.timeout(15000) }); } catch { r = null; }
      if (r && r.ok) { this.down = 0; return r; }
      if (r && r.status === 429) this.hit = Date.now();
      if (r && r.status !== 429 && r.status < 500) { const e = new Error(`the Bitcoin network service answered ${r.status}`); e.status = r.status; throw e; }
      last = r ? `the Bitcoin network service answered ${r.status}` : last;
      down = !r || r.status === 429 || r.status === 503;
      if (!r && attempt >= 1) break;
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
    if (down) this.down = Date.now();
    throw new Error(`${last}; try again in a minute`);
  }
  async get(path, max = 65536) {
    const t = await capped(await this.raw(path), max);
    try { return JSON.parse(t); } catch { throw new Error("the Bitcoin network service returned malformed data"); }
  }
  async address(a) {
    const j = await this.get(`/address/${a}`);
    const s = (x) => ({ funded: Number(x.funded_txo_count) || 0, spent: Number(x.spent_txo_count) || 0, in: BigInt(x.funded_txo_sum || 0), out: BigInt(x.spent_txo_sum || 0) });
    const c = s(j.chain_stats || {}), m = s(j.mempool_stats || {});
    return { funded: c.funded + m.funded, spent: c.spent + m.spent, balance: c.in + m.in - c.out - m.out };
  }
  async utxos(a) {
    const list = await this.get(`/address/${a}/utxo`, 400000);
    if (!Array.isArray(list)) throw new Error("the Bitcoin network service returned a malformed coin list");
    if (list.length > 500) throw new Error("this address holds more than 500 coins, more than the coin servers list; move them with Bitcoin Core");
    return list.map((u) => {
      if (!u || !/^[0-9a-f]{64}$/.test(u.txid) || !Number.isInteger(u.vout) || u.vout < 0 || !Number.isSafeInteger(u.value) || u.value <= 0) throw new Error("the Bitcoin network service returned a malformed coin");
      return { txid: u.txid, vout: u.vout, value: BigInt(u.value), confirmed: !!(u.status && u.status.confirmed) };
    });
  }
  async txHex(txid) {
    const t = (await capped(await this.raw(`/tx/${txid}/hex`), 8000100)).trim();
    if (t.length % 2 || t.length < 120 || t.length > 8000000 || !/^[0-9a-f]+$/.test(t)) throw new Error("the Bitcoin network service returned a malformed transaction");
    return t;
  }
  async blockRoot(height) {
    if (!Number.isSafeInteger(height) || height < 0) throw new Error("bad block height");
    const hash = (await capped(await this.raw(`/block-height/${height}`), 200)).trim();
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("the Bitcoin network service returned a malformed block hash");
    const head = (await capped(await this.raw(`/block/${hash}/header`), 400)).trim();
    if (!/^[0-9a-f]{160}$/.test(head)) throw new Error("the Bitcoin network service returned a malformed block header");
    const h = unhex(head);
    if (hex(dsha(h).reverse()) !== hash) throw new Error("the block header does not match its hash");
    const time = (h[68] | (h[69] << 8) | (h[70] << 16)) + h[71] * 2 ** 24;
    return { hash, root: hex(h.slice(36, 68).reverse()), time };
  }
  async feeRate() {
    const ok = (v) => Number.isFinite(v) && v >= 1;
    try { const j = await this.get("/v1/fees/recommended"); if (ok(Number(j.halfHourFee))) return Number(j.halfHourFee); } catch {}
    const j = await this.get("/fee-estimates");
    if (ok(Number(j["3"]))) return Number(j["3"]);
    throw new Error("no fee estimate");
  }
  async broadcast(txhex) {
    let r;
    try { r = await fetch(this.base + "/tx", { method: "POST", body: txhex, redirect: "error", signal: AbortSignal.timeout(20000) }); } catch { throw new Error("could not reach the Bitcoin network service to send"); }
    const text = (await capped(r, 4096).catch(() => "")).trim();
    if (!r.ok) { const e = new Error(`the network refused the transaction: ${scrub(text)}`); e.refused = r.status < 500 && r.status !== 429; throw e; }
    if (!/^[0-9a-f]{64}$/.test(text)) throw new Error("the network service returned an unexpected answer");
    return text;
  }
}

export class Network {
  constructor(bases, pace = 300, test = false) {
    this.list = bases.map((b) => (typeof b === "string" ? new Esplora(b, 0) : b));
    this.test = test;
    this.paceBase = pace;
  }
  get pace() { return this.paceBase && this.list.some((e) => Date.now() - (e.hit || 0) < 120000) ? Math.max(this.paceBase, 1500) : this.paceBase; }
  set pace(v) { this.paceBase = v; }
  async each(fn, fresh = false) {
    const resting = (e) => Date.now() - (e.down || 0) < 180000;
    const skip = fresh || this.list.every(resting) ? () => false : resting;
    const r = await Promise.allSettled(this.list.map((e) => (skip(e) ? Promise.reject(new Error("the Bitcoin network service is not answering; skipped for a few minutes")) : fn(e))));
    return r.map((x) => (x.status === "fulfilled" ? { ok: true, value: x.value } : { ok: false, error: x.reason }));
  }
  async both(fn) {
    const r = await this.each(fn);
    const ok = r.filter((x) => x.ok).map((x) => x.value);
    if (!ok.length) throw r[0].error;
    return ok;
  }
  async address(a, strict = false) {
    const r = await this.each((e) => e.address(a));
    const ok = r.filter((x) => x.ok).map((x) => x.value);
    if (!ok.length || (strict && ok.length !== r.length)) throw (r.find((x) => !x.ok) || {}).error || new Error("could not reach the Bitcoin network");
    const pick = strict ? Math.min : Math.max;
    return { funded: pick(...ok.map((x) => x.funded)), spent: pick(...ok.map((x) => x.spent)), balance: ok[0].balance, complete: ok.length === r.length };
  }
  async coins(a) {
    const r = await this.each((e) => e.utxos(a));
    const ok = r.filter((x) => x.ok).map((x) => x.value);
    if (!ok.length) throw r[0].error;
    const key = (c) => `${c.txid}:${c.vout}:${c.value}`;
    const sets = ok.map((l) => new Set(l.map(key)));
    const agreed = sets.every((s) => s.size === sets[0].size && [...s].every((k) => sets[0].has(k)));
    const seen = new Map();
    for (const l of ok) for (const c of l) {
      const k = `${c.txid}:${c.vout}`;
      const prev = seen.get(k);
      seen.set(k, prev ? { ...prev, confirmed: prev.confirmed && c.confirmed } : c);
    }
    if (this.test) return { coins: [...seen.values()], agreed: true, complete: true };
    return { coins: [...seen.values()], agreed, complete: ok.length === r.length };
  }
  async utxos(a) { return (await this.coins(a)).coins; }
  async txHex(txid) {
    let err = null;
    for (const e of this.list) { try { return await e.txHex(txid); } catch (x) { err = x; } }
    throw err;
  }
  async feeRate() {
    const all = await this.both((e) => e.feeRate()).catch(() => { throw new Error("could not get a fee rate from the Bitcoin network; try again in a minute"); });
    let rate = Math.ceil(this.test ? Math.min(Math.max(...all), 3 * Math.min(...all)) : Math.max(...all));
    if (all.length === this.list.length) this.agreedFee = rate;
    else if (this.agreedFee) rate = Math.max(rate, this.agreedFee);
    return Math.min(rate, this.test ? TEST_MAX_FEE_RATE : MAX_FEE_RATE);
  }
  async broadcast(txhex) {
    const errs = [];
    for (const e of this.list) { try { return await e.broadcast(txhex); } catch (x) { errs.push(x); } }
    const err = errs.find((x) => !x.refused) || errs[0];
    if (errs.every((x) => x.refused)) err.refused = true; else err.refused = false;
    throw err;
  }
  async outspent(txid, vout, strict = false, fresh = false) {
    const r = await this.each((e) => e.get(`/tx/${txid}/outspend/${vout}`), fresh);
    const ok = r.filter((x) => x.ok).map((x) => x.value);
    if (!ok.length || (strict && ok.length !== r.length)) throw (r.find((x) => !x.ok) || {}).error || new Error("could not reach the Bitcoin network");
    if (strict) return ok.every((j) => j && j.spent === true);
    if (ok.some((j) => j && j.spent === true)) return true;
    if (ok.length !== r.length) throw new Error("only one Bitcoin network service answered");
    return false;
  }
  async blockRoot(height) {
    const r = await this.each((e) => e.blockRoot(height));
    const ok = r.filter((x) => x.ok).map((x) => x.value);
    if (ok.length !== r.length) throw (r.find((x) => !x.ok) || {}).error || new Error("could not reach the Bitcoin network");
    if (!ok.every((b) => b.root === ok[0].root && b.hash === ok[0].hash)) throw new Error("the two coin servers disagree about a block");
    return ok[0];
  }
  async status(txid, strict = false) {
    const r = await this.each((e) => e.get(`/tx/${txid}/status`));
    if (strict && !this.test) {
      const ok = r.filter((x) => x.ok);
      return { known: ok.length > 0, confirmed: ok.length === r.length && ok.every((x) => x.value && x.value.confirmed === true) };
    }
    const hit = r.find((x) => x.ok);
    if (hit) return { known: true, confirmed: hit.value.confirmed === true };
    return { known: false, definite: r.every((x) => x.error && x.error.status === 404) };
  }
}

export const SLIPSTREAM = "https://slipstream.mara.com/api";

export class Slipstream {
  constructor(base = SLIPSTREAM) { this.base = base.replace(/\/$/, ""); }
  async submit(txhex, txid) {
    if (!/^([0-9a-f]{2})+$/.test(txhex)) throw new Error("bad transaction");
    let r;
    try { r = await fetch(this.base + "/transactions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tx_hex: txhex }), redirect: "error", signal: AbortSignal.timeout(20000) }); }
    catch { const e = new Error("could not reach the private miner service"); e.transport = true; throw e; }
    let j = null;
    try { j = JSON.parse(await capped(r, 16384)); } catch { j = null; }
    if (!r.ok || !j || j.status !== "success") {
      const e = new Error(`the private miner service refused the transaction: ${scrub((j && j.message) || r.status)}`);
      if (r.status >= 500 || r.status === 429 || !j) e.transport = true; else e.refused = true;
      throw e;
    }
    if (String(j.message).trim() !== txid) throw new Error("the private miner service reported a different transaction id");
    return txid;
  }
  async status(txid) {
    if (!/^[0-9a-f]{64}$/.test(txid)) throw new Error("bad transaction id");
    let r;
    try { r = await fetch(`${this.base}/transactions/status?tx_id=${txid}`, { redirect: "error", signal: AbortSignal.timeout(15000) }); } catch { throw new Error("could not reach the private miner service"); }
    const j = await capped(r, 65536).then((t) => JSON.parse(t)).catch(() => null);
    if (r.status === 400 && j && j.is_success === false) return { known: false, definite: true };
    if (!r.ok || !j || !j.transaction || j.transaction.txid !== txid) throw new Error(`the private miner service answered ${r.status}`);
    const st = j.transaction.status || {};
    return { known: true, confirmed: st.confirmed === true, height: Number.isInteger(st.block_height) ? st.block_height : null, nextBlock: j.is_next_block === true };
  }
}

const OUTPOINT = /^[0-9a-f]{64}:\d{1,6}$/;
const MAX_SCAN = 200;

export class BtcWallet {
  static async fromMaster(master, net = "main", api = null) {
    if (!NETWORKS[net]) throw new Error("unknown Bitcoin network");
    const seed = await bip39Seed(toWords(master).join(" "));
    let node = await masterNode(seed);
    seed.fill(0);
    for (const i of [84, NETWORKS[net].coin, 0]) { const next = await hardened(node, i); node.chain.fill(0); node = next; }
    const w = new BtcWallet();
    w.net = net;
    w.api = api || new Network(NETWORKS[net].api, 300, !!NETWORKS[net].test);
    w.branches = [await hardened(node, 0), await hardened(node, 1)];
    node.chain.fill(0);
    w.cache = new Map();
    w.verified = new Map();
    w.pending = [];
    w.revealed = new Set();
    w.held = new Set();
    w.store = null;
    return w;
  }

  wipe() {
    if (this.branches) for (const b of this.branches) b.chain.fill(0);
    this.branches = null;
    if (this.cache) this.cache.clear();
    this.view = null;
  }

  cleanPending(list) {
    const now = Date.now();
    return (Array.isArray(list) ? list : []).filter((p) => p && /^[0-9a-f]{64}$/.test(p.txid) && Array.isArray(p.inputs) && p.inputs.length && p.inputs.every((o) => typeof o === "string" && OUTPOINT.test(o))
      && (p.change === null || p.change === undefined || (typeof p.change === "string" && p.change.length <= 90)) && Number.isFinite(p.at))
      .map((p) => ({ txid: p.txid, inputs: p.inputs.slice(0, 500), change: p.change || null, at: Math.min(p.at, now), sentPrivately: p.sentPrivately === true }));
  }

  setPending(list) { this.pending = this.cleanPending(list); }

  sync() {
    if (!this.store) return;
    this.pending = this.cleanPending(this.store.loadPending());
    const r = this.store.loadRevealed();
    this.revealed = new Set((Array.isArray(r) ? r : []).filter((a) => typeof a === "string" && a.length <= 90));
  }

  persist() {
    if (!this.store) return;
    this.store.savePending(this.pending);
    this.store.saveRevealed([...this.revealed]);
  }

  async key(branch, index) {
    if (!this.branches) throw new Error("the wallet locked");
    const k = `${branch}/${index}`;
    if (!this.cache.has(k)) {
      const child = await hardened(this.branches[branch], index);
      child.chain.fill(0);
      const pub = compressed(child.key);
      this.cache.set(k, { branch, index, key: child.key, address: segwitEncode(NETWORKS[this.net].hrp, 0, hash160(pub)) });
    }
    return this.cache.get(k);
  }

  async scan(progress) {
    this.sync();
    const signedBefore = this.signs || 0;
    const out = [];
    const BATCH = 3;
    const pendingChange = new Set(this.pending.map((p) => p.change).filter(Boolean));
    let complete = true;
    for (const branch of [0, 1]) {
      let empty = 0;
      for (let i = 0; empty < GAP[branch] && i < MAX_SCAN; i += BATCH) {
        const keys = await Promise.all(Array.from({ length: BATCH }, (_, j) => this.key(branch, i + j)));
        const stats = await Promise.all(keys.map((k) => this.api.address(k.address)));
        keys.forEach((k, j) => {
          if (stats[j].complete === false) complete = false;
          const st = stats[j], used = st.funded > 0 || pendingChange.has(k.address) || this.revealed.has(k.address) || (this.held && this.held.has(k.address));
          if (empty < GAP[branch]) { empty = used ? 0 : empty + 1; out.push({ branch, index: i + j, address: k.address, funded: st.funded, spent: st.spent, used, coins: [], balance: 0n, incoming: 0n, exposed: false, disputed: false, unavailable: false }); }
        });
        if (progress) progress(out.length);
        if (this.api.pace) await new Promise((res) => setTimeout(res, this.api.pace));
      }
    }
    const live = new Set(), unsure = new Set();
    for (const r of out.filter((x) => x.funded > 0)) {
      try {
        const got = this.api.coins ? await this.api.coins(r.address) : { coins: await this.api.utxos(r.address), agreed: true, complete: true };
        r.coins = got.coins;
        r.disputed = !got.agreed || !got.complete;
      } catch { r.unavailable = true; r.coins = []; }
      if (r.unavailable || r.disputed) unsure.add(r.address);
      for (const c of r.coins) live.add(`${c.txid}:${c.vout}`);
      if (this.api.pace) await new Promise((res) => setTimeout(res, this.api.pace));
    }
    const dropped = new Set(unsure.size || !complete ? [] : this.pending.filter((p) => !p.inputs.some((o) => live.has(o))).map((p) => p.txid));
    if (dropped.size) {
      this.pending = this.pending.filter((p) => !dropped.has(p.txid));
      if (this.store) this.store.savePending(this.cleanPending(this.store.loadPending()).filter((p) => !dropped.has(p.txid)));
    }
    const spent = new Set(this.pending.flatMap((p) => p.inputs));
    const own = new Set(this.pending.map((p) => p.txid));
    for (const r of out) {
      const free = r.coins.filter((c) => !spent.has(`${c.txid}:${c.vout}`));
      r.coins = free.filter((c) => c.confirmed || own.has(c.txid));
      r.incoming = free.filter((c) => !(c.confirmed || own.has(c.txid))).reduce((n, c) => n + c.value, 0n);
      r.balance = r.coins.reduce((n, c) => n + c.value, 0n);
      r.exposed = (r.spent > 0 || this.revealed.has(r.address)) && (r.balance > 0n || r.incoming > 0n);
    }
    {
      const change = new Set(this.pending.map((p) => p.change).filter(Boolean));
      for (const r of out) if (change.has(r.address)) r.used = true;
    }
    this.view = out;
    this.scannedAt = (this.signs || 0) === signedBefore ? Date.now() : 0;
    return out;
  }

  fresh(branch) {
    if (!this.view) throw new Error("scan the wallet first");
    const row = this.view.find((r) => r.branch === branch && !r.used);
    if (!row) throw new Error("no unused address found");
    return row;
  }

  receiveAddress() { return this.fresh(0).address; }

  hold(addresses) {
    this.held = new Set(addresses);
    if (this.view) for (const r of this.view) if (this.held.has(r.address)) r.used = true;
  }

  balance() {
    if (!this.view) throw new Error("scan the wallet first");
    return this.view.reduce((s, r) => s + r.balance, 0n);
  }

  incoming() {
    if (!this.view) throw new Error("scan the wallet first");
    return this.view.reduce((s, r) => s + r.incoming, 0n);
  }

  doubtful() {
    if (!this.view) throw new Error("scan the wallet first");
    return this.view.filter((r) => r.disputed || r.unavailable);
  }

  exposed() {
    if (!this.view) throw new Error("scan the wallet first");
    return this.view.filter((r) => r.exposed && r.balance > 0n && !r.disputed && !r.unavailable);
  }

  async verifyCoin(c, address) {
    const k = `${c.txid}:${c.vout}`;
    if (!this.verified.has(k)) {
      const tx = readTx(unhex(await this.api.txHex(c.txid)));
      if (tx.txid !== c.txid) throw new Error("the Bitcoin network service returned the wrong transaction for one of your coins");
      const out = tx.outs[c.vout];
      if (!out) throw new Error("the Bitcoin network service reported a coin that does not exist");
      this.verified.set(k, out);
    }
    const out = this.verified.get(k);
    if (hex(out.script) !== hex(outputScript(address, this.net))) throw new Error("one of the reported coins does not belong to this wallet's address");
    if (out.value !== c.value) throw new Error("the Bitcoin network service misreported the amount of one of your coins, so nothing was signed");
  }

  async checked(inputs) {
    for (const i of inputs) await this.verifyCoin(i, i.address);
    return inputs;
  }

  ownScripts() {
    return new Set([...this.view.map((r) => r.address), ...this.pending.map((p) => p.change).filter(Boolean)].map((a) => hex(outputScript(a, this.net))));
  }

  spendable() {
    const held = this.reserved || new Set();
    return this.view.filter((r) => r.balance > 0n && !r.disputed && !r.unavailable).map((r) => ({ ...r, coins: r.coins.filter((c) => !held.has(`${c.txid}:${c.vout}`)) })).filter((r) => r.coins.length);
  }

  freshMany(branch, n) {
    if (!this.view) throw new Error("scan the wallet first");
    const rows = this.view.filter((r) => r.branch === branch && !r.used).slice(0, n);
    if (rows.length < n) throw new Error("not enough unused addresses in view; refresh the wallet");
    return rows;
  }

  async vaultPlan(outputs, feeRate, avoid = []) {
    if (!this.view) throw new Error("scan the wallet first");
    if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > MAX_FEE_RATE) throw new Error(`fee rate must be 1 to ${MAX_FEE_RATE} sat/vB`);
    const need = outputs.reduce((n, o) => n + o.value, 0n);
    const skip = new Set(avoid);
    const holders = this.spendable().filter((h) => !skip.has(h.address)).sort((a, b) => (b.exposed - a.exposed) || (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
    const change = this.fresh(1);
    const outBytes = outputs.reduce((n, o) => n + outputVbytes(o.script), 0);
    const vsize = (n, withChange) => Math.ceil(10.5 + n * 68 + outBytes + (withChange ? 31 : 0));
    const picked = [];
    let total = 0n;
    for (const h of holders) {
      const k = await this.key(h.branch, h.index);
      for (const c of h.coins) { picked.push({ ...c, key: k.key, address: h.address, branch: h.branch, index: h.index }); total += c.value; }
      if (total >= need + BigInt(Math.ceil(vsize(picked.length, true) * feeRate))) break;
    }
    if (!picked.length) throw new Error("this wallet holds no confirmed bitcoin");
    await this.checked(picked);
    const fee = (withChange) => BigInt(Math.ceil(vsize(picked.length, withChange) * feeRate));
    let rest = total - need - fee(true);
    const outs = outputs.slice();
    if (rest < DUST) {
      if (total - need - fee(false) < 0n) throw new Error("not enough confirmed bitcoin for this vault and its fee");
      rest = 0n;
    } else outs.push({ value: rest, script: outputScript(change.address, this.net) });
    return { inputs: picked, outputs: outs, fee: total - need - rest, send: need, change: rest > 0n ? change.address : null, touched: [...new Set(picked.map((p) => p.address))], total, rate: feeRate };
  }

  async plan(to, amount, feeRate, sweep = false) {
    if (!this.view) throw new Error("scan the wallet first");
    const script = outputScript(to.trim(), this.net);
    if (this.ownScripts().has(hex(script))) throw new Error("sending to one of this wallet's own addresses would reuse it; use a fresh address");
    if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > MAX_FEE_RATE) throw new Error(`fee rate must be 1 to ${MAX_FEE_RATE} sat/vB`);
    const holders = this.spendable().sort((a, b) => (b.exposed - a.exposed) || (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
    const change = this.fresh(1);
    const picked = [];
    let total = 0n;
    const vsize = (n, withChange) => Math.ceil(10.5 + n * 68 + outputVbytes(script) + (withChange ? 31 : 0));
    for (const h of holders) {
      const k = await this.key(h.branch, h.index);
      for (const c of h.coins) { picked.push({ ...c, key: k.key, address: h.address }); total += c.value; }
      if (!sweep && total >= BigInt(amount) + BigInt(Math.ceil(vsize(picked.length, true) * feeRate))) break;
    }
    if (!picked.length) throw new Error(this.doubtful().length ? "the two coin servers disagree about this wallet's coins right now, so nothing was signed; try again in a few minutes" : "this wallet holds no confirmed bitcoin");
    await this.checked(picked);
    const fee = (withChange) => BigInt(Math.ceil(vsize(picked.length, withChange) * feeRate));
    const send = sweep ? total - fee(false) : BigInt(amount);
    if (send < dustFor(script)) throw new Error("the amount is below what the Bitcoin network relays to this kind of address");
    let rest = total - send - fee(true);
    const outputs = [{ value: send, script }];
    if (sweep || rest < DUST) {
      if (total - send - fee(false) < 0n) throw new Error("not enough confirmed bitcoin for this amount and fee");
      rest = 0n;
    } else outputs.push({ value: rest, script: outputScript(change.address, this.net) });
    const touched = [...new Set(picked.map((p) => p.address))];
    return { inputs: picked, outputs, fee: total - send - rest, send, change: rest > 0n ? change.address : null, touched, total, rate: feeRate, skipped: this.doubtful().length };
  }

  async securePlan(feeRate) {
    const risky = this.exposed();
    if (!risky.length) throw new Error("no confirmed coin in this wallet is exposed");
    if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > MAX_FEE_RATE) throw new Error(`fee rate must be 1 to ${MAX_FEE_RATE} sat/vB`);
    const to = this.fresh(1);
    const inputs = [];
    for (const r of risky) {
      const k = await this.key(r.branch, r.index);
      for (const c of r.coins) inputs.push({ ...c, key: k.key, address: r.address });
    }
    await this.checked(inputs);
    const total = inputs.reduce((s, i) => s + i.value, 0n);
    const fee = BigInt(Math.ceil((10.5 + inputs.length * 68 + 31) * feeRate));
    if (total - fee < DUST) throw new Error("the exposed coins are worth less than the fee to move them");
    return { inputs, outputs: [{ value: total - fee, script: outputScript(to.address, this.net) }], fee, send: total - fee, change: to.address, to: to.address, touched: risky.map((r) => r.address), total, rate: feeRate };
  }

  sign(plan) {
    const tx = signTx(plan.inputs, plan.outputs);
    this.sync();
    for (const i of plan.inputs) this.revealed.add(i.address);
    if (!this.pending.some((p) => p.txid === tx.txid)) this.pending.push({ txid: tx.txid, inputs: plan.inputs.map((i) => `${i.txid}:${i.vout}`), change: plan.change, at: Date.now(), sentPrivately: false });
    this.persist();
    this.signs = (this.signs || 0) + 1;
    this.scannedAt = 0;
    return tx;
  }

  markPrivate(txid) {
    this.sync();
    for (const p of this.pending) if (p.txid === txid) p.sentPrivately = true;
    this.persist();
  }

  forget(txid) {
    this.sync();
    this.pending = this.pending.filter((p) => p.txid !== txid);
    this.persist();
    this.scannedAt = 0;
  }

  async broadcast(tx, { private: hidden = false, miner = null } = {}) {
    if (hidden) {
      if (this.net !== "main") throw new Error("private sending to miners works on Bitcoin mainnet only");
      this.markPrivate(tx.txid);
      await (miner || new Slipstream()).submit(tx.hex, tx.txid);
      return { ...tx, private: true };
    }
    const id = await this.api.broadcast(tx.hex);
    if (id !== tx.txid) throw new Error("the network service reported a different transaction id");
    return tx;
  }

  async send(plan, opts = {}) {
    const tx = this.sign(plan);
    try { return await this.broadcast(tx, opts); }
    catch (e) { if (e.refused && !opts.private) this.forget(tx.txid); throw e; }
  }
}
