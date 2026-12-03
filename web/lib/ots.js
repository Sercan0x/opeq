import { sha256 } from "./sha256.js";
import { ripemd160, hex, concat } from "./bitcoin.js";

export const CALENDARS = ["https://a.pool.opentimestamps.org", "https://b.pool.opentimestamps.org"];
export const MAGIC = Uint8Array.from([0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94]);
export const PENDING = "83dfe30d2ef90c8e";
export const BITCOIN = "0588960d73d71901";
const UNARY = { 0x08: "sha256", 0x03: "ripemd160", 0xf2: "reverse" };
const BINARY = { 0xf0: "append", 0xf1: "prepend" };
const MAX_MSG = 4096, MAX_DEPTH = 256, MAX_NODES = 4096;

function reader(bytes) {
  let i = 0;
  const r = {
    byte() { if (i >= bytes.length) throw new Error("timestamp ended early"); return bytes[i++]; },
    take(n) { if (n < 0 || i + n > bytes.length) throw new Error("timestamp ended early"); const b = bytes.slice(i, i + n); i += n; return b; },
    uint() { let v = 0, shift = 0; for (;;) { const b = r.byte(); v += (b & 0x7f) * 2 ** shift; if (!(b & 0x80)) break; shift += 7; if (shift > 49) throw new Error("number too large"); } return v; },
    bytes(max) { const n = r.uint(); if (n > max) throw new Error("field too long"); return r.take(n); },
    done: () => i === bytes.length,
  };
  return r;
}

function uint(v) {
  const out = [];
  do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 0x80; out.push(b); } while (v);
  return Uint8Array.from(out);
}
const vbytes = (b) => concat(uint(b.length), b);

export function apply(op, msg) {
  let out;
  if (op.op === "sha256") out = sha256(msg);
  else if (op.op === "ripemd160") out = ripemd160(msg);
  else if (op.op === "reverse") out = msg.slice().reverse();
  else if (op.op === "append") out = concat(msg, op.arg);
  else if (op.op === "prepend") out = concat(op.arg, msg);
  else throw new Error("unknown timestamp operation");
  if (out.length > MAX_MSG) throw new Error("timestamp message too long");
  return out;
}

export function parse(bytes, msg) {
  const r = reader(bytes);
  let nodes = 0;
  const node = (m, depth) => {
    if (depth > MAX_DEPTH || ++nodes > MAX_NODES) throw new Error("timestamp too deep");
    const t = { msg: m, atts: [], ops: [] };
    const one = (tag) => {
      if (tag === 0x00) {
        const kind = hex(r.take(8));
        const payload = r.bytes(8192);
        t.atts.push({ kind, payload });
      } else if (UNARY[tag]) {
        const op = { op: UNARY[tag] };
        t.ops.push({ ...op, next: node(apply(op, m), depth + 1) });
      } else if (BINARY[tag]) {
        const op = { op: BINARY[tag], arg: r.bytes(MAX_MSG) };
        t.ops.push({ ...op, next: node(apply(op, m), depth + 1) });
      } else throw new Error(`unsupported timestamp operation 0x${tag.toString(16)}`);
    };
    let tag = r.byte();
    while (tag === 0xff) { one(r.byte()); tag = r.byte(); }
    one(tag);
    return t;
  };
  const t = node(msg, 0);
  if (!r.done()) throw new Error("extra bytes after the timestamp");
  return t;
}

const TAGS = { sha256: 0x08, ripemd160: 0x03, reverse: 0xf2, append: 0xf0, prepend: 0xf1 };
export function serialize(t) {
  const parts = [];
  const items = [...t.atts.map((a) => ({ a })), ...t.ops.map((o) => ({ o }))];
  if (!items.length) throw new Error("empty timestamp");
  items.forEach((it, n) => {
    if (n < items.length - 1) parts.push(Uint8Array.of(0xff));
    if (it.a) parts.push(Uint8Array.of(0x00), unhex8(it.a.kind), vbytes(it.a.payload));
    else { parts.push(Uint8Array.of(TAGS[it.o.op])); if (it.o.arg) parts.push(vbytes(it.o.arg)); parts.push(serialize(it.o.next)); }
  });
  return concat(...parts);
}
function unhex8(h) { return Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16)); }

export function file(t) {
  if (t.msg.length !== 32) throw new Error("a timestamp file needs a 32-byte digest");
  return concat(MAGIC, uint(1), Uint8Array.of(0x08), t.msg, serialize(t));
}

export function readFile(bytes) {
  if (bytes.length < MAGIC.length + 34 || hex(bytes.slice(0, MAGIC.length)) !== hex(MAGIC)) throw new Error("not an OpenTimestamps file");
  const r = bytes.slice(MAGIC.length);
  if (r[0] !== 1 || r[1] !== 0x08) throw new Error("unsupported OpenTimestamps file");
  return parse(r.slice(34), r.slice(2, 34));
}

const sameOp = (a, b) => a.op === b.op && hex(a.arg || new Uint8Array()) === hex(b.arg || new Uint8Array());
export function merge(into, from) {
  if (hex(into.msg) !== hex(from.msg)) throw new Error("cannot merge timestamps of different messages");
  for (const a of from.atts) if (!into.atts.some((x) => x.kind === a.kind && hex(x.payload) === hex(a.payload))) into.atts.push(a);
  for (const o of from.ops) {
    const hit = into.ops.find((x) => sameOp(x, o));
    if (hit) merge(hit.next, o.next); else into.ops.push(o);
  }
  return into;
}

export function walk(t, fn) { fn(t); for (const o of t.ops) walk(o.next, fn); }

export function pendingUri(a) {
  const r = reader(a.payload);
  const u = new TextDecoder().decode(r.bytes(1000));
  if (!r.done()) throw new Error("bad pending attestation");
  return u;
}
export function bitcoinHeight(a) {
  const r = reader(a.payload);
  const h = r.uint();
  if (!r.done()) throw new Error("bad Bitcoin attestation");
  return h;
}

const ACCEPT = { Accept: "application/vnd.opentimestamps.v1" };
async function post(cal, digest, fetcher) {
  const r = await fetcher(`${cal}/digest`, { method: "POST", body: digest, headers: ACCEPT, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`the timestamp calendar answered ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (b.length > 10000) throw new Error("the timestamp calendar answered too much");
  return parse(b, digest);
}

export async function stamp(digest, { calendars = CALENDARS, fetcher = fetch } = {}) {
  const got = await Promise.allSettled(calendars.map((c) => post(c, digest, fetcher)));
  const ok = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
  if (!ok.length) throw new Error("could not reach a timestamp calendar; it tries again later");
  const t = { msg: digest, atts: [], ops: [] };
  for (const x of ok) merge(t, x);
  return { tree: t, calendars: ok.length };
}

export async function upgrade(t, { calendars = CALENDARS, fetcher = fetch } = {}) {
  const todo = [];
  walk(t, (n) => { for (const a of n.atts) if (a.kind === PENDING) todo.push({ n, a }); });
  let changed = 0;
  for (const { n, a } of todo) {
    let uri;
    try { uri = pendingUri(a).replace(/\/$/, ""); } catch { continue; }
    if (!calendars.includes(uri)) continue;
    try {
      const r = await fetcher(`${uri}/timestamp/${hex(n.msg)}`, { headers: ACCEPT, signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length > 20000) continue;
      const sub = parse(b, n.msg);
      let anchored = false;
      walk(sub, (x) => { if (x.atts.some((y) => y.kind === BITCOIN)) anchored = true; });
      if (!anchored) continue;
      merge(n, sub);
      n.atts = n.atts.filter((y) => y !== a);
      changed++;
    } catch {}
  }
  return changed;
}

export function anchors(t) {
  const out = [];
  walk(t, (n) => { for (const a of n.atts) if (a.kind === BITCOIN) { try { out.push({ height: bitcoinHeight(a), root: hex(n.msg.slice().reverse()), size: n.msg.length }); } catch {} } });
  return out;
}

export async function verify(t, blockRoot) {
  const list = anchors(t).filter((a) => a.size === 32).sort((a, b) => a.height - b.height);
  for (const a of list) {
    try {
      const b = await blockRoot(a.height);
      if (b.root === a.root) return { height: a.height, time: b.time, hash: b.hash };
    } catch {}
  }
  return null;
}

export const pending = (t) => { let n = 0; walk(t, (x) => { n += x.atts.filter((a) => a.kind === PENDING).length; }); return n; };
