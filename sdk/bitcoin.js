import * as B from "./src/lib/bitcoin.js";
import * as T from "./src/lib/tripwire.js";
import * as S from "./src/lib/seal.js";
import * as O from "./src/lib/ots.js";
import * as M from "./src/lib/mnemonic.js";
import { sha256 } from "./src/lib/sha256.js";

const enc = new TextEncoder();
const INSPECT = Symbol.for("nodejs.util.inspect.custom");
const hide = (o, name, value) => Object.defineProperty(o, name, { value, writable: true, enumerable: false, configurable: false });
const NETS = { main: "main", mainnet: "main", signet: "signet" };
const MAX_SATS = 21000000n * 100000000n;
const SEAL_WAIT = 3600000;
const KIT_FORMAT = "OPEQ Bitcoin recovery kit v1";
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

function netOf(network) {
  const n = NETS[network];
  if (!n) throw new Error("network must be main or signet");
  return n;
}

function sats(v, what = "amount") {
  let n;
  if (typeof v === "bigint") n = v;
  else if (typeof v === "number" && Number.isSafeInteger(v)) n = BigInt(v);
  else if (typeof v === "string" && /^[0-9]{1,16}$/.test(v)) n = BigInt(v);
  else throw new Error(`${what} must be a whole number of satoshis (bigint, integer or digit string)`);
  if (n < 1n || n > MAX_SATS) throw new Error(`${what} is out of range`);
  return n;
}

function servers(list, net) {
  if (list == null) return B.NETWORKS[net].api.slice();
  if (!Array.isArray(list) || list.length < 2 || list.length > 4) throw new Error("servers must list two to four Esplora API URLs from different providers");
  const hosts = new Set();
  for (const u of list) {
    let x;
    try { x = new URL(u); } catch { throw new Error("each server must be an https URL"); }
    if (x.protocol !== "https:" && !(x.protocol === "http:" && LOCAL.has(x.hostname))) throw new Error("each server must be an https URL (plain http only for localhost)");
    if (x.username || x.password || x.search || x.hash) throw new Error("server URLs must not carry credentials, a query or a fragment");
    hosts.add(x.host.toLowerCase());
  }
  if (hosts.size !== list.length) throw new Error("the servers must be different providers, or comparing them means nothing");
  return list.map((u) => u.replace(/\/$/, ""));
}

function cleanList(v, max) {
  return Array.isArray(v) ? v.slice(0, max) : [];
}

class Book {
  constructor(store, id) {
    this.store = store;
    this.id = id;
    this.r = { pending: [], revealed: [], seals: {} };
    this.dirty = false;
  }
  async load() {
    const r = await this.store.get(this.id);
    if (r && r.kind === "opeq-bitcoin") this.r = { pending: cleanList(r.pending, 500), revealed: cleanList(r.revealed, 5000), seals: S.cleanSeals(r.seals) };
    this.dirty = false;
  }
  async flush() {
    if (!this.dirty) return;
    await this.store.put({ id: this.id, kind: "opeq-bitcoin", v: 1, pending: this.r.pending, revealed: this.r.revealed, seals: this.r.seals });
    this.dirty = false;
  }
  loadPending() { return this.r.pending; }
  savePending(l) { this.r.pending = cleanList(l, 500); this.dirty = true; }
  loadRevealed() { return this.r.revealed; }
  saveRevealed(l) { this.r.revealed = [...new Set([...this.r.revealed, ...l])].slice(0, 5000); this.dirty = true; }
  loadSeals() { return S.cleanSeals(this.r.seals); }
  saveSeal(a, rec) {
    const all = S.cleanSeals(this.r.seals);
    const cur = all[a];
    if (cur && cur.c === rec.c && cur.height !== null && rec.height === null) return;
    all[a] = rec;
    this.r.seals = S.cleanSeals(all);
    this.dirty = true;
  }
}

const summary = (p) => ({ send: p.send, fee: p.fee, feeRate: p.rate, change: p.change, from: p.touched.slice(), inputs: p.inputs.length, total: p.total });

export class BitcoinWallet {
  static async open(words, { network = "main", store, servers: list } = {}) {
    const m = M.fromWords(Array.isArray(words) ? words.join(" ") : String(words));
    try { return await BitcoinWallet.fromMaster(m, { network, store, servers: list }); } finally { m.fill(0); }
  }

  static async fromMaster(master, { network = "main", store, servers: list } = {}) {
    const net = netOf(network);
    if (!store) throw new Error("pass a store: FileStore.open(dir) in Node, IdbStore in a browser, MemoryStore for tests");
    const urls = servers(list, net);
    const wid = B.hex(sha256(enc.encode("opeq/bitcoin/wallet-id/v1"), master)).slice(0, 32);
    const w = await B.BtcWallet.fromMaster(master, net, new B.Network(urls));
    const book = new Book(store, `btc:${net}:${wid}`);
    await book.load();
    w.store = book;
    const out = new BitcoinWallet();
    hide(out, "w", w);
    hide(out, "book", book);
    hide(out, "busy", Promise.resolve());
    hide(out, "chain", net === "main" ? w.api : new B.Network(B.NETWORKS.main.api));
    out.network = net;
    out.id = wid;
    return out;
  }

  toJSON() { return { network: this.network, id: this.id }; }
  [INSPECT]() { return `BitcoinWallet { network: '${this.network}' }`; }

  live() { if (!this.w || !this.w.branches) throw new Error("this Bitcoin wallet is closed"); }

  one(fn) {
    const run = this.busy.then(fn, fn);
    this.busy = run.catch(() => {});
    return run;
  }

  scan(progress) {
    return this.one(async () => {
      this.live();
      await this.book.load();
      await this.w.scan(progress);
      await this.book.flush();
      return this.summary();
    });
  }

  summary() {
    this.live();
    const w = this.w;
    return {
      balance: w.balance(),
      incoming: w.incoming(),
      receiveAddress: w.receiveAddress(),
      exposed: w.exposed().map((r) => ({ address: r.address, balance: r.balance })),
      uncertain: w.doubtful().map((r) => r.address),
      addresses: w.view.filter((r) => r.used || r.balance > 0n || r.incoming > 0n).map((r) => ({ address: r.address, change: r.branch === 1, balance: r.balance, incoming: r.incoming, exposed: r.exposed })),
    };
  }

  receiveAddress() { this.live(); return this.w.receiveAddress(); }
  balance() { this.live(); return this.w.balance(); }
  feeRate() { this.live(); return this.w.api.feeRate(); }

  async fresh() {
    if (!this.w.view || !this.w.scannedAt || Date.now() - this.w.scannedAt > 60000) {
      await this.book.load();
      await this.w.scan();
      await this.book.flush();
    }
  }

  async rate(feeRate) {
    if (feeRate == null) return this.w.api.feeRate();
    if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > B.MAX_FEE_RATE) throw new Error(`feeRate must be 1 to ${B.MAX_FEE_RATE} sat/vB`);
    return feeRate;
  }

  async build(to, amount, { feeRate, sweep = false, maxFeePercent = 5 } = {}) {
    this.live();
    if (typeof to !== "string" || to.length > 100) throw new Error("pass a Bitcoin address");
    if (!Number.isFinite(maxFeePercent) || maxFeePercent <= 0 || maxFeePercent > 100) throw new Error("maxFeePercent must be above 0 and at most 100");
    await this.fresh();
    const n = sweep ? 1n : sats(amount);
    const p = await this.w.plan(to, n, await this.rate(feeRate), sweep === true);
    if (p.fee * 10000n > p.send * BigInt(Math.round(maxFeePercent * 100))) throw new Error(`the fee would be ${p.fee} sats, more than ${maxFeePercent}% of the amount; pass a higher maxFeePercent to accept it`);
    return p;
  }

  preview(to, amount, opts = {}) {
    return this.one(async () => summary(await this.build(to, amount, opts)));
  }

  hidden(priv) {
    if (priv !== undefined && typeof priv !== "boolean") throw new Error("private must be true or false");
    const hidden = priv === undefined ? this.network === "main" : priv;
    if (hidden && this.network !== "main") throw new Error("private sending to a miner works on Bitcoin mainnet only");
    return hidden;
  }

  async push(p, priv) {
    const hidden = this.hidden(priv);
    try {
      const tx = await this.w.send(p, { private: hidden });
      return { txid: tx.txid, private: hidden, ...summary(p) };
    } finally { await this.book.flush(); }
  }

  send(to, amount, opts = {}) {
    return this.one(async () => { this.hidden(opts.private); return this.push(await this.build(to, amount, opts), opts.private); });
  }

  moveExposed({ feeRate, private: priv } = {}) {
    return this.one(async () => {
      this.live();
      this.hidden(priv);
      await this.fresh();
      return this.push(await this.w.securePlan(await this.rate(feeRate)), priv);
    });
  }

  status(txid) {
    this.live();
    if (typeof txid !== "string" || !/^[0-9a-f]{64}$/.test(txid)) throw new Error("pass a transaction id (64 hex digits)");
    const p = this.w.pending.find((x) => x.txid === txid);
    return p && p.sentPrivately ? new B.Slipstream().status(txid) : this.w.api.status(txid);
  }

  tripwire({ strict = false } = {}) {
    this.live();
    return T.check(this.w.api, this.network, strict === true);
  }

  seal({ max = 6 } = {}) {
    return this.one(async () => {
      this.live();
      if (!Number.isInteger(max) || max < 0 || max > 50) throw new Error("max must be a whole number from 0 to 50");
      await this.fresh();
      const w = this.w;
      const all = this.book.loadSeals();
      const recv = w.receiveAddress();
      const change = new Set(w.pending.map((p) => p.change).filter(Boolean));
      const want = w.view.filter((r) => !all[r.address] && (r.balance > 0n || r.incoming > 0n || r.address === recv || change.has(r.address))).slice(0, max);
      const sealed = [], confirmed = [];
      let error = null;
      for (const r of want) {
        try {
          const k = await w.key(r.branch, r.index);
          const s = await S.seal(k.key, this.network);
          if (s.address !== r.address) throw new Error("a seal named the wrong address");
          this.book.saveSeal(s.address, s.record);
          sealed.push(s.address);
        } catch (e) { error = e.message; break; }
      }
      await this.book.flush();
      const roots = new Map();
      const blockRoot = (h) => { if (!roots.has(h)) roots.set(h, this.chain.blockRoot(h)); return roots.get(h); };
      const now = Date.now();
      const due = Object.entries(this.book.loadSeals()).filter(([, rec]) => rec.height === null && now - rec.at >= SEAL_WAIT && now - rec.tried >= SEAL_WAIT).sort((a, b) => a[1].tried - b[1].tried).slice(0, 6);
      for (const [a, rec] of due) {
        let next;
        try { next = await S.confirm(rec, blockRoot); } catch { next = { ...rec, tried: Date.now() }; }
        this.book.saveSeal(a, next);
        if (next.height !== null) confirmed.push(a);
      }
      await this.book.flush();
      return { sealed, confirmed, error };
    });
  }

  seals() {
    this.live();
    return Object.entries(this.book.loadSeals()).map(([address, r]) => ({ address, commitment: r.c, sealedAt: r.at, bitcoinBlock: r.height, blockTime: r.time || null }));
  }

  recoveryKit({ includeSignatures = false } = {}) {
    return this.one(async () => {
      this.live();
      await this.fresh();
      const all = this.book.loadSeals();
      const rows = this.w.view.filter((r) => all[r.address]);
      const entries = [], skipped = [];
      for (const r of rows) {
        try { entries.push(S.kitEntry((await this.w.key(r.branch, r.index)).key, this.network, all[r.address], includeSignatures === true)); }
        catch { skipped.push(r.address); }
      }
      return {
        kit: {
          format: KIT_FORMAT,
          scheme: "PACT/v1 (Paradigm, May 2026): commitment = SHA256(\"PACT/v1 commitment\" || salt || SHA256(BIP-322 full signature)), timestamped with OpenTimestamps",
          network: S.NETWORK_NAMES[this.network],
          salt_rule: "salt = SHA256(\"OPEQ PACT salt v1\" || private key || scriptPubKey); the BIP-322 signature uses plain RFC 6979 nonces with no extra entropy and no low-R grinding, so both rebuild from the 24 words",
          created: new Date().toISOString(),
          seals: entries,
        },
        skipped,
      };
    });
  }

  close() {
    if (this.w) this.w.wipe();
  }
}

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
const md = (a, m) => { const r = a % m; return r < 0n ? r + m : r; };
function inv(a, m) {
  let [r0, r1, t0, t1] = [md(a, m), m, 1n, 0n];
  while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [t0, t1] = [t1, t0 - q * t1]; }
  if (r0 !== 1n) throw new Error("no inverse");
  return md(t0, m);
}
function pw(b, e, m) { let r = 1n; b = md(b, m); while (e) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }
function padd(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a[0] === b[0]) {
    if (md(a[1] + b[1], P) === 0n) return null;
    const l = md(3n * a[0] * a[0] * inv(2n * a[1], P), P);
    const x = md(l * l - 2n * a[0], P);
    return [x, md(l * (a[0] - x) - a[1], P)];
  }
  const l = md((b[1] - a[1]) * inv(b[0] - a[0], P), P);
  const x = md(l * l - a[0] - b[0], P);
  return [x, md(l * (a[0] - x) - a[1], P)];
}
function pmul(k, pt) { let r = null; while (k) { if (k & 1n) r = padd(r, pt); pt = padd(pt, pt); k >>= 1n; } return r; }
const big = (b) => (b.length ? BigInt("0x" + B.hex(b)) : 0n);

function point(pub) {
  if (pub.length !== 33 || (pub[0] !== 2 && pub[0] !== 3)) throw new Error("the signature's public key is not a compressed key");
  const x = big(pub.slice(1));
  if (x >= P) throw new Error("the signature's public key is not on the curve");
  const rhs = md(x ** 3n + 7n, P);
  let y = pw(rhs, (P + 1n) / 4n, P);
  if (md(y * y, P) !== rhs) throw new Error("the signature's public key is not on the curve");
  if ((y & 1n) !== BigInt(pub[0] & 1)) y = P - y;
  return [x, y];
}

function derInt(b, at) {
  if (b[at] !== 0x02) throw new Error("bad signature encoding");
  const len = b[at + 1];
  if (!len || len > 33 || at + 2 + len > b.length) throw new Error("bad signature encoding");
  const v = b.slice(at + 2, at + 2 + len);
  if (v[0] & 0x80) throw new Error("bad signature encoding");
  if (len > 1 && v[0] === 0 && !(v[1] & 0x80)) throw new Error("bad signature encoding");
  return { v: big(v), next: at + 2 + len };
}

function parseSig(sig) {
  if (sig.length < 9 || sig.length > 73 || sig[sig.length - 1] !== 0x01) throw new Error("the signature must be a DER signature with SIGHASH_ALL");
  const d = sig.slice(0, -1);
  if (d[0] !== 0x30 || d[1] !== d.length - 2) throw new Error("bad signature encoding");
  const r = derInt(d, 2), s = derInt(d, r.next);
  if (s.next !== d.length) throw new Error("bad signature encoding");
  if (r.v < 1n || r.v >= N || s.v < 1n || s.v > N / 2n) throw new Error("the signature values are out of range (high S is refused)");
  return { r: r.v, s: s.v };
}

function verifyEcdsa(z, { r, s }, Q) {
  const w = inv(s, N);
  const R = padd(pmul(md(z * w, N), G), pmul(md(r * w, N), Q));
  return !!R && md(R[0], N) === r;
}

function readProof(full) {
  let p = 0;
  const rd = (n) => { if (p + n > full.length) throw new Error("the proof transaction ended early"); const o = full.slice(p, p + n); p += n; return o; };
  const vi = () => { const f = rd(1)[0]; if (f >= 0xfd) throw new Error("the proof transaction is not a BIP-322 proof"); return f; };
  if (B.hex(rd(4)) !== "00000000") throw new Error("the proof transaction must have version 0");
  if (B.hex(rd(2)) !== "0001") throw new Error("the proof must be a segwit transaction");
  if (vi() !== 1) throw new Error("the proof must spend exactly one input");
  const prev = rd(32), vout = B.hex(rd(4));
  if (vi() !== 0) throw new Error("the proof input must have an empty scriptSig");
  const seq = B.hex(rd(4));
  if (vi() !== 1) throw new Error("the proof must have exactly one output");
  const value = B.hex(rd(8)), sl = vi(), script = B.hex(rd(sl));
  if (vi() !== 2) throw new Error("the proof witness must hold a signature and a public key");
  const sig = rd(vi()), pub = rd(vi());
  if (B.hex(rd(4)) !== "00000000") throw new Error("the proof transaction must have locktime 0");
  if (p !== full.length) throw new Error("extra bytes after the proof transaction");
  if (vout !== "00000000" || seq !== "00000000" || value !== "0000000000000000" || script !== "6a") throw new Error("the proof transaction is not a BIP-322 to_sign transaction");
  return { prev, sig, pub };
}

const b64 = (s) => {
  if (typeof s !== "string" || s.length > 60000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error("bad base64");
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const hexField = (v, what, len) => {
  if (typeof v !== "string" || !/^([0-9a-f]{2})+$/.test(v) || (len && v.length !== len * 2)) throw new Error(`${what} must be lowercase hex${len ? ` of ${len} bytes` : ""}`);
  return B.unhex(v);
};

export async function verifySeal(entry, { network = "main", blockRoot, servers: list } = {}) {
  const out = { valid: false, address: null, signature: "not included", block: null, problems: [] };
  try {
    const net = netOf(network);
    if (!entry || typeof entry !== "object") throw new Error("pass a seal entry from a recovery kit");
    if (typeof entry.address !== "string" || entry.address.length > 100) throw new Error("the entry has no address");
    out.address = entry.address;
    const prog = B.segwitDecode(B.NETWORKS[net].hrp, entry.address);
    if (!prog || prog.version !== 0 || prog.program.length !== 20) throw new Error("only native segwit v0 key-hash (bc1q) addresses can be sealed");
    const script = B.concat(Uint8Array.of(0x00, 0x14), prog.program);
    if (hexField(entry.scriptPubKey, "scriptPubKey").length !== 22 || entry.scriptPubKey !== B.hex(script)) throw new Error("the scriptPubKey does not match the address");
    const salt = hexField(entry.salt, "salt", 32);
    if (entry.message !== S.pactMessage(net, script, salt)) throw new Error("the message is not the PACT/v1 message for this address, network and salt");
    const commitment = hexField(entry.commitment, "commitment", 32);
    if (entry.bip322_full_signature != null) {
      const full = b64(entry.bip322_full_signature);
      const pf = readProof(full);
      const spend = S.toSpend(script, S.messageHash(entry.message));
      if (B.hex(pf.prev.slice().reverse()) !== spend) throw new Error("the proof does not spend the BIP-322 to_spend transaction for this message and address");
      if (B.hex(B.hash160(pf.pub)) !== B.hex(prog.program)) throw new Error("the proof's public key does not belong to the address");
      const z = big(B.sighash({ version: 0, locktime: 0, inputs: [{ txid: spend, vout: 0, sequence: 0 }], outputs: [{ value: 0n, script: Uint8Array.of(0x6a) }] }, 0, prog.program, 0n));
      if (!verifyEcdsa(z, parseSig(pf.sig), point(pf.pub))) throw new Error("the BIP-322 signature does not verify");
      if (B.hex(S.pactCommitment(salt, full)) !== entry.commitment) throw new Error("the commitment does not match the salt and the signed proof");
      out.signature = "verified";
    }
    const tree = O.readFile(b64(entry.opentimestamps_file));
    if (B.hex(tree.msg) !== B.hex(commitment)) throw new Error("the timestamp file is for a different commitment");
    const root = blockRoot || ((h) => new B.Network(servers(list, "main")).blockRoot(h));
    out.block = await O.verify(tree, root);
    if (!out.block) out.problems.push(O.pending(tree) ? "the timestamp is not written into a Bitcoin block yet" : "no Bitcoin block confirms this timestamp");
    if (entry.bitcoin_block != null && out.block && entry.bitcoin_block !== out.block.height) out.problems.push(`the kit says block ${entry.bitcoin_block}, the timestamp proves block ${out.block.height}`);
    out.valid = !!out.block && out.problems.length === 0;
  } catch (e) { out.problems.push(e.message); }
  return out;
}

export async function verifyKit(kit, opts = {}) {
  if (!kit || typeof kit !== "object" || kit.format !== KIT_FORMAT || !Array.isArray(kit.seals)) throw new Error("not an OPEQ Bitcoin recovery kit");
  const network = Object.keys(S.NETWORK_NAMES).find((k) => S.NETWORK_NAMES[k] === kit.network);
  if (!network) throw new Error("the kit names an unknown network");
  if (kit.seals.length > 2000) throw new Error("the kit holds too many seals");
  const roots = new Map();
  const base = opts.blockRoot || ((h) => new B.Network(servers(opts.servers, "main")).blockRoot(h));
  const blockRoot = (h) => { if (!roots.has(h)) roots.set(h, Promise.resolve().then(() => base(h))); return roots.get(h); };
  const out = [];
  for (const e of kit.seals) out.push(await verifySeal(e, { network, blockRoot }));
  return { network, seals: out, valid: out.length > 0 && out.every((x) => x.valid) };
}

export function tripwireAddresses(network = "main") {
  const net = netOf(network);
  return { canaries: T.canaries(net).map((c) => ({ address: c.address, publicKey: c.pubHex, counter: c.ctr })), satoshiCoins: net === "main" ? T.EARLY.map(([txid, height]) => ({ txid, vout: 0, height })) : [] };
}
