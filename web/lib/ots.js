import { sha256 } from "./sha256.js";
import { ripemd160, hex, concat } from "./bitcoin.js";

export const CALENDARS = ["https://a.pool.opentimestamps.org", "https://b.pool.opentimestamps.org"];
export const UPGRADE = ["https://alice.btc.calendar.opentimestamps.org", "https://bob.btc.calendar.opentimestamps.org", "https://finney.calendar.eternitywall.com", "https://btc.calendar.catallaxy.com"];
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

const MAX_WORK = 1 << 20;
export function parse(bytes, msg) {
  const r = reader(bytes);
  let nodes = 0, work = 0;
  const run = (op, m) => { work += m.length + (op.arg ? op.arg.length : 0); if (work > MAX_WORK) throw new Error("timestamp too costly to check"); return apply(op, m); };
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
        t.ops.push({ ...op, next: node(run(op, m), depth + 1) });
      } else if (BINARY[tag]) {
        const op = { op: BINARY[tag], arg: r.bytes(MAX_MSG) };
        if (!op.arg.length) throw new Error("empty timestamp argument");
        t.ops.push({ ...op, next: node(run(op, m), depth + 1) });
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
  if (!r.done() || !/^[A-Za-z0-9._/:-]+$/.test(u)) throw new Error("bad pending attestation");
  return u;
}
export function bitcoinHeight(a) {
  const r = reader(a.payload);
  const h = r.uint();
  if (!r.done()) throw new Error("bad Bitcoin attestation");
  return h;
}

const ACCEPT = { Accept: "application/vnd.opentimestamps.v1" };
export const MIN_HEIGHT = 900000;
const MAX_CHAIN = 400;
const MAX_STORED = 24000;

async function body(r, max) {
  const len = Number(r.headers && r.headers.get ? r.headers.get("content-length") : NaN);
  if (Number.isFinite(len) && len > max) throw new Error("the timestamp calendar answered too much");
  if (!r.body || !r.body.getReader) {
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length > max) throw new Error("the timestamp calendar answered too much");
    return b;
  }
  const reader = r.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { reader.cancel().catch(() => {}); throw new Error("the timestamp calendar answered too much"); }
    parts.push(value);
  }
  return concat(...parts);
}

export function chain(t) {
  const ops = [];
  let n = t;
  for (;;) {
    if (n.ops.length + n.atts.length !== 1) throw new Error("a calendar answer must be a single path");
    if (n.atts.length) return { ops, end: n, att: n.atts[0] };
    ops.push(n.ops[0]);
    if (ops.length > MAX_CHAIN) throw new Error("a calendar answer is too long");
    n = n.ops[0].next;
  }
}

function checkPending(t, upgradeFrom) {
  const c = chain(t);
  if (c.att.kind !== PENDING || !upgradeFrom.includes(pendingUri(c.att)) || c.ops.length > 16) throw new Error("the calendar answered with an unexpected timestamp");
  return t;
}

function checkAnchor(t) {
  const c = chain(t);
  if (c.att.kind !== BITCOIN || c.end.msg.length !== 32 || bitcoinHeight(c.att) < MIN_HEIGHT) throw new Error("the calendar answered with an unexpected anchor");
  return t;
}

function fits(t) {
  const b = serialize(t);
  if (b.length > MAX_STORED) throw new Error("timestamp grew too large");
  parse(b, t.msg);
  return t;
}

const opts = (extra) => ({ ...extra, headers: ACCEPT, redirect: "error", signal: AbortSignal.timeout(15000) });

async function post(cal, digest, fetcher, upgradeFrom) {
  const r = await fetcher(`${cal}/digest`, opts({ method: "POST", body: digest }));
  if (!r.ok) throw new Error(`the timestamp calendar answered ${r.status}`);
  return checkPending(parse(await body(r, 4000), digest), upgradeFrom);
}

export async function stamp(digest, { calendars = CALENDARS, upgradeFrom = UPGRADE, fetcher = fetch } = {}) {
  const got = await Promise.allSettled(calendars.map((c) => post(c, digest, fetcher, upgradeFrom)));
  const ok = got.filter((g) => g.status === "fulfilled").map((g) => g.value);
  if (!ok.length) throw new Error("could not reach a timestamp calendar; it tries again later");
  const t = { msg: digest, atts: [], ops: [] };
  for (const x of ok) merge(t, x);
  return { tree: fits(t), calendars: ok.length };
}

export async function upgrade(t, { upgradeFrom = UPGRADE, fetcher = fetch } = {}) {
  const todo = [];
  walk(t, (n) => { for (const a of n.atts) if (a.kind === PENDING) todo.push({ n, a }); });
  const done = await Promise.all(todo.slice(0, 4).map(async ({ n, a }) => {
    try {
      const uri = pendingUri(a);
      if (!upgradeFrom.includes(uri)) return null;
      const r = await fetcher(`${uri}/timestamp/${hex(n.msg)}`, opts({}));
      if (!r.ok) return null;
      return { n, a, sub: checkAnchor(parse(await body(r, 20000), n.msg)) };
    } catch { return null; }
  }));
  let changed = 0;
  for (const d of done) {
    if (!d) continue;
    const before = serialize(t);
    try {
      merge(d.n, d.sub);
      d.n.atts = d.n.atts.filter((y) => y !== d.a);
      fits(t);
      changed++;
    } catch {
      const back = parse(before, t.msg);
      t.atts = back.atts; t.ops = back.ops;
      return changed;
    }
  }
  return changed;
}

export function anchors(t) {
  const out = [];
  const go = (n, hashed) => {
    for (const a of n.atts) if (a.kind === BITCOIN && hashed) { try { out.push({ height: bitcoinHeight(a), root: hex(n.msg.slice().reverse()), size: n.msg.length }); } catch {} }
    for (const o of n.ops) go(o.next, hashed || o.op === "sha256");
  };
  go(t, false);
  return out;
}

export async function verify(t, blockRoot) {
  const seen = new Set();
  const list = anchors(t).filter((a) => a.size === 32 && a.height >= MIN_HEIGHT).sort((a, b) => a.height - b.height).filter((a) => !seen.has(a.height) && seen.add(a.height)).slice(0, 3);
  for (const a of list) {
    try {
      const b = await blockRoot(a.height);
      if (b.root === a.root) return { height: a.height, time: b.time, hash: b.hash };
    } catch {}
  }
  return null;
}

export const pending = (t) => { let n = 0; walk(t, (x) => { n += x.atts.filter((a) => a.kind === PENDING).length; }); return n; };
