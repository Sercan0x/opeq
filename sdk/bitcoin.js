import * as B from "./src/lib/bitcoin.js";
import * as T from "./src/lib/tripwire.js";
import * as S from "./src/lib/seal.js";
import * as O from "./src/lib/ots.js";
import * as M from "./src/lib/mnemonic.js";
import { sha256 } from "./src/lib/sha256.js";
import { withLock } from "./src/lib/vaultstore.js";
import { installLocks } from "./locks.js";

installLocks();

const enc = new TextEncoder();
const INSPECT = Symbol.for("nodejs.util.inspect.custom");
const NETS = Object.freeze(Object.assign(Object.create(null), { main: "main", mainnet: "main", signet: "signet" }));
const MAX_SATS = 21000000n * 100000000n;
const SEAL_WAIT = 3600000;
const FORGET_AFTER = 3 * 86400000;
const KIT_FORMAT = "OPEQ Bitcoin recovery kit v1";
const MAX_KIT = 500, MAX_HEIGHTS = 600;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LIVE = new WeakMap();

function netOf(network) {
  const n = typeof network === "string" ? NETS[network] : undefined;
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

function provider(x) {
  const host = x.hostname.toLowerCase().replace(/\.$/, "");
  if (LOOPBACK.has(host)) return `loopback:${x.port}`;
  if (/^[0-9.]+$/.test(host) || host.startsWith("[")) throw new Error("server URLs must use a host name, not an IP address (only localhost may be an address)");
  return host.split(".").slice(-2).join(".");
}

function servers(list, net) {
  if (list == null) return B.NETWORKS[net].api.slice();
  if (!Array.isArray(list) || list.length < 2 || list.length > 4) throw new Error("servers must list two to four Esplora API URLs from different providers");
  const seen = new Set(), out = [];
  for (const u of list) {
    if (typeof u !== "string" || u.length > 300 || /[?#@\s]/.test(u)) throw new Error("server URLs must not carry credentials, a query, a fragment or spaces");
    let x;
    try { x = new URL(u); } catch { throw new Error("each server must be an https URL"); }
    const local = LOOPBACK.has(x.hostname.toLowerCase());
    if (x.protocol !== "https:" && !(x.protocol === "http:" && local)) throw new Error("each server must be an https URL (plain http only for localhost)");
    seen.add(provider(x));
    out.push((x.origin + x.pathname).replace(/\/+$/, ""));
  }
  if (seen.size !== list.length) throw new Error("the servers must be different providers, or comparing them means nothing");
  return out;
}

const cleanList = (v, max) => (Array.isArray(v) ? v.slice(-max) : []);

class Book {
  constructor(store, id) {
    this.store = store;
    this.id = id;
    this.r = { pending: [], revealed: [], seals: Object.create(null) };
  }
  async load() {
    const r = await this.store.get(this.id);
    this.r = r && r.kind === "opeq-bitcoin"
      ? { pending: cleanList(r.pending, 500), revealed: cleanList(r.revealed, 5000), seals: S.cleanSeals(r.seals) }
      : { pending: [], revealed: [], seals: Object.create(null) };
  }
  async flush() {
    if (typeof this.store.live === "function") this.store.live();
    await this.store.put({ id: this.id, kind: "opeq-bitcoin", v: 1, pending: this.r.pending, revealed: this.r.revealed, seals: { ...this.r.seals } });
  }
  loadPending() { return this.r.pending; }
  savePending(l) { this.r.pending = cleanList(l, 500); }
  loadRevealed() { return this.r.revealed; }
  saveRevealed(l) { this.r.revealed = cleanList([...new Set([...this.r.revealed, ...l])], 5000); }
  loadSeals() { return S.cleanSeals(this.r.seals); }
  saveSeal(a, rec) {
    const all = S.cleanSeals(this.r.seals);
    const cur = all[a];
    if (cur && cur.height !== null && rec.height === null) return;
    if (cur && cur.c === rec.c && cur.at < rec.at && rec.height === null) return;
    all[a] = rec;
    this.r.seals = S.cleanSeals(all);
  }
}

function summary(p) {
  const fee = p.inputs.reduce((n, i) => n + i.value, 0n) - p.outputs.reduce((n, o) => n + o.value, 0n);
  return { send: p.send, fee, feeRate: p.rate, change: p.change, from: p.touched.slice(), inputs: p.inputs.length, total: p.total };
}

function percent(v, what) {
  if (!Number.isFinite(v) || v <= 0 || v > 100) throw new Error(`${what} must be above 0 and at most 100`);
  return BigInt(Math.round(v * 100));
}

export class BitcoinWallet {
  #w; #book; #chain; #busy = Promise.resolve(); #store; #closed = false;

  static async open(words, opts = {}) {
    const m = M.fromWords(Array.isArray(words) ? words.join(" ") : String(words));
    try { return await BitcoinWallet.fromMaster(m, opts); } finally { m.fill(0); }
  }

  static async fromMaster(master, { network = "main", store, servers: list, api, blockRoot } = {}) {
    const net = netOf(network);
    if (!store || typeof store.get !== "function" || typeof store.put !== "function") throw new Error("pass a store: FileStore.open(dir) in Node, IdbStore in a browser, MemoryStore for tests");
    if (api != null && (list != null || typeof api.address !== "function" || typeof api.coins !== "function" || typeof api.txHex !== "function" || typeof api.broadcast !== "function")) throw new Error("pass either servers or a complete api object, not both");
    if (blockRoot != null && typeof blockRoot !== "function") throw new Error("blockRoot must be a function of the block height");
    const urls = api ? null : servers(list, net);
    const wid = B.hex(sha256(enc.encode("opeq/bitcoin/wallet-id/v1"), master)).slice(0, 32);
    const id = `btc:${net}:${wid}`;
    const live = LIVE.get(store) || new Set();
    if (live.has(id)) throw new Error("this Bitcoin wallet is already open on this store; use that object, or close it first");
    live.add(id);
    LIVE.set(store, live);
    let w;
    try {
      w = await B.BtcWallet.fromMaster(master, net, api || new B.Network(urls));
      const out = new BitcoinWallet();
      const book = new Book(store, id);
      await book.load();
      w.store = book;
      out.#w = w;
      out.#book = book;
      out.#store = store;
      out.#chain = blockRoot ? { blockRoot } : net === "main" && !api ? w.api : new B.Network(B.NETWORKS.main.api);
      out.network = net;
      return out;
    } catch (e) {
      live.delete(id);
      if (w) w.wipe();
      throw e;
    }
  }

  toJSON() { return { network: this.network }; }
  [INSPECT]() { return `BitcoinWallet { network: '${this.network}' }`; }

  #live() { if (this.#closed || !this.#w || !this.#w.branches) throw new Error("this Bitcoin wallet is closed"); }

  #one(fn) {
    const job = async () => {
      this.#live();
      return withLock(`opeq-btc:${this.#book.id}`, async () => {
        this.#live();
        const before = JSON.stringify(this.#book.r.pending);
        await this.#book.load();
        this.#w.sync();
        if (JSON.stringify(this.#book.r.pending) !== before) this.#w.scannedAt = 0;
        return fn();
      }, { wait: true });
    };
    const run = this.#busy.then(job, job);
    this.#busy = run.catch(() => {});
    return run;
  }

  scan(progress) {
    return this.#one(async () => {
      await this.#w.scan(progress);
      await this.#book.flush();
      return this.#summary();
    });
  }

  #summary() {
    const w = this.#w;
    return {
      balance: w.balance(),
      incoming: w.incoming(),
      receiveAddress: w.receiveAddress(),
      exposed: w.exposed().map((r) => ({ address: r.address, balance: r.balance })),
      uncertain: w.doubtful().map((r) => r.address),
      pending: w.pending.map((p) => ({ txid: p.txid, private: p.sentPrivately, since: p.at })),
      addresses: w.view.filter((r) => r.used || r.balance > 0n || r.incoming > 0n).map((r) => ({ address: r.address, change: r.branch === 1, balance: r.balance, incoming: r.incoming, exposed: r.exposed })),
    };
  }

  receiveAddress() { this.#live(); return this.#w.receiveAddress(); }
  balance() { this.#live(); return this.#w.balance(); }
  feeRate() { this.#live(); return this.#w.api.feeRate(); }

  async #fresh() {
    if (!this.#w.view || !this.#w.scannedAt || Date.now() - this.#w.scannedAt > 60000) {
      await this.#w.scan();
      await this.#book.flush();
    }
  }

  async #rate(feeRate) {
    if (feeRate == null) return this.#w.api.feeRate();
    if (!Number.isFinite(feeRate) || feeRate < 1 || feeRate > B.MAX_FEE_RATE) throw new Error(`feeRate must be 1 to ${B.MAX_FEE_RATE} sat/vB`);
    return feeRate;
  }

  #hidden(priv) {
    if (priv !== undefined && typeof priv !== "boolean") throw new Error("private must be true or false");
    const hidden = priv === undefined ? this.network === "main" : priv;
    if (hidden && this.network !== "main") throw new Error("private sending to a miner works on Bitcoin mainnet only");
    return hidden;
  }

  #feeCheck(p, { maxFeePercent = 5, maxFee } = {}, base) {
    const fee = summary(p).fee;
    if (fee * 10000n > base * percent(maxFeePercent, "maxFeePercent")) throw new Error(`the fee would be ${fee} sats, more than ${maxFeePercent}% of the amount; pass a higher maxFeePercent to accept it`);
    if (maxFee != null && fee > sats(maxFee, "maxFee")) throw new Error(`the fee would be ${fee} sats, above your maxFee`);
  }

  async #leftBehind(p, leaveIncoming) {
    if (leaveIncoming === true) return;
    const used = new Set(p.inputs.map((i) => `${i.txid}:${i.vout}`));
    let left = 0;
    for (const a of p.touched) {
      const got = this.#w.api.coins ? await this.#w.api.coins(a) : { coins: await this.#w.api.utxos(a) };
      if (got.coins.some((c) => !used.has(`${c.txid}:${c.vout}`))) left++;
    }
    if (left) throw new Error(`${left === 1 ? "an address" : `${left} addresses`} in this spend also ${left === 1 ? "holds" : "hold"} coins this spend does not take (unconfirmed or just arrived); they would stay behind a public key. Wait for them to confirm and scan again, or pass leaveIncoming: true`);
  }

  async #build(to, amount, opts) {
    const { feeRate, sweep = false, leaveIncoming } = opts;
    if (typeof to !== "string" || to.length > 100) throw new Error("pass a Bitcoin address");
    if (typeof sweep !== "boolean") throw new Error("sweep must be true or false");
    if (sweep && amount != null) throw new Error("pass no amount with sweep: true, it sends everything");
    percent(opts.maxFeePercent ?? 5, "maxFeePercent");
    await this.#fresh();
    this.#live();
    const n = sweep ? 1n : sats(amount);
    const p = await this.#w.plan(to, n, await this.#rate(feeRate), sweep);
    this.#live();
    this.#feeCheck(p, opts, p.send);
    await this.#leftBehind(p, leaveIncoming);
    this.#live();
    return p;
  }

  preview(to, amount, opts = {}) {
    return this.#one(async () => summary(await this.#build(to, amount, opts)));
  }

  async #push(p, priv) {
    const hidden = this.#hidden(priv);
    this.#live();
    const tx = this.#w.sign(p);
    if (hidden) this.#w.markPrivate(tx.txid);
    await this.#book.flush();
    try {
      await this.#w.broadcast(tx, { private: hidden });
      await this.#book.flush().catch(() => {});
    } catch (e) {
      if (e.refused) { this.#w.forget(tx.txid); await this.#book.flush().catch(() => {}); }
      else { e.txid = tx.txid; e.message += `; the transaction ${tx.txid} may still arrive, so its coins stay reserved until checkPending() can tell`; }
      throw e;
    }
    return { txid: tx.txid, private: hidden, ...summary(p) };
  }

  send(to, amount, opts = {}) {
    return this.#one(async () => { this.#hidden(opts.private); return this.#push(await this.#build(to, amount, opts), opts.private); });
  }

  sendAll(to, opts = {}) {
    return this.send(to, null, { ...opts, sweep: true });
  }

  moveExposed(opts = {}) {
    return this.#one(async () => {
      this.#hidden(opts.private);
      percent(opts.maxFeePercent ?? 5, "maxFeePercent");
      await this.#fresh();
      const p = await this.#w.securePlan(await this.#rate(opts.feeRate));
      this.#feeCheck(p, opts, p.total);
      await this.#leftBehind(p, opts.leaveIncoming);
      return this.#push(p, opts.private);
    });
  }

  async #where(txid, sentPrivately) {
    const pub = await this.#w.api.status(txid).catch(() => ({ known: false, definite: false }));
    if (pub.known) return { known: true, confirmed: pub.confirmed, where: "network" };
    let miner = { known: false, definite: !sentPrivately && this.network !== "main" };
    if (this.network === "main") miner = await new B.Slipstream().status(txid).catch(() => ({ known: false, definite: false }));
    if (miner.known) return { known: true, confirmed: miner.confirmed, where: "miner", nextBlock: miner.nextBlock };
    return { known: false, definite: !!(pub.definite && miner.definite) };
  }

  status(txid) {
    if (typeof txid !== "string" || !/^[0-9a-f]{64}$/.test(txid)) return Promise.reject(new Error("pass a transaction id (64 hex digits)"));
    return this.#one(async () => {
      const p = this.#w.pending.find((x) => x.txid === txid);
      if (p && p.sentPrivately) {
        const miner = await new B.Slipstream().status(txid).catch(() => ({ known: false, definite: false }));
        if (miner.known) return { known: true, confirmed: miner.confirmed, where: "miner", nextBlock: miner.nextBlock };
      }
      return this.#where(txid, p ? p.sentPrivately : true);
    });
  }

  checkPending() {
    return this.#one(async () => {
      const out = [];
      for (const p of this.#w.pending.slice()) {
        const st = await this.#where(p.txid, p.sentPrivately);
        if (!st.known && st.definite && Date.now() - p.at > FORGET_AFTER) { this.#w.forget(p.txid); out.push({ txid: p.txid, released: true }); }
        else out.push({ txid: p.txid, released: false, ...st });
      }
      await this.#book.flush();
      return out;
    });
  }

  tripwire() {
    return this.#one(async () => {
      const loose = await T.check(this.#w.api, this.network, false);
      if (loose.level === "none") return { ...loose, level: loose.errors ? "unknown" : "none" };
      const strict = await T.check(this.#w.api, this.network, true);
      if (strict.level === "alarm") return strict;
      return { ...loose, level: loose.level === "alarm" ? "watch" : loose.level, confirmed: false };
    });
  }

  seal({ max = 6 } = {}) {
    return this.#one(async () => {
      if (!Number.isInteger(max) || max < 0 || max > 50) throw new Error("max must be a whole number from 0 to 50");
      await this.#fresh();
      const w = this.#w;
      const all = this.#book.loadSeals();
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
          this.#book.saveSeal(s.address, s.record);
          sealed.push(s.address);
        } catch (e) { error = e.message; break; }
      }
      await this.#book.flush();
      const roots = new Map();
      const blockRoot = (h) => { if (!roots.has(h)) roots.set(h, this.#chain.blockRoot(h)); return roots.get(h); };
      const now = Date.now();
      const due = Object.entries(this.#book.loadSeals()).filter(([, rec]) => rec.height === null && now - rec.at >= SEAL_WAIT && now - rec.tried >= SEAL_WAIT).sort((a, b) => a[1].tried - b[1].tried).slice(0, 6);
      for (const [a, rec] of due) {
        let next;
        try { next = await S.confirm(rec, blockRoot); } catch { next = { ...rec, tried: Date.now() }; }
        this.#book.saveSeal(a, next);
        if (next.height !== null) confirmed.push(a);
      }
      await this.#book.flush();
      return { sealed, confirmed, error };
    });
  }

  seals() {
    this.#live();
    return Object.entries(this.#book.loadSeals()).map(([address, r]) => ({ address, commitment: r.c, sealedAt: r.at, bitcoinBlock: r.height, blockTime: r.time || null }));
  }

  recoveryKit({ includeSignatures = false } = {}) {
    if (typeof includeSignatures !== "boolean") return Promise.reject(new Error("includeSignatures must be true or false"));
    return this.#one(async () => {
      const all = this.#book.loadSeals();
      const left = new Set(Object.keys(all));
      const keys = new Map();
      for (const branch of [0, 1]) for (let i = 0; i < 200 && left.size; i++) {
        const k = await this.#w.key(branch, i);
        if (left.has(k.address)) { keys.set(k.address, k); left.delete(k.address); }
      }
      const entries = [], skipped = [...left];
      for (const [a, k] of keys) {
        try { entries.push(S.kitEntry(k.key, this.network, all[a], includeSignatures)); }
        catch { skipped.push(a); }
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
    if (this.#closed) return;
    this.#closed = true;
    const done = () => {
      if (this.#w) this.#w.wipe();
      const live = this.#store && LIVE.get(this.#store);
      if (live && this.#book) live.delete(this.#book.id);
    };
    this.#busy.then(done, done);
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
const mp = (a) => md(a, P);
function jdbl([x, y, z]) {
  if (y === 0n || z === 0n) return [0n, 1n, 0n];
  const a = mp(x * x), b = mp(y * y), c = mp(b * b);
  const d = mp(2n * (mp((x + b) * (x + b)) - a - c));
  const e = mp(3n * a), f = mp(e * e);
  const x3 = mp(f - 2n * d);
  return [x3, mp(e * (d - x3) - 8n * c), mp(2n * y * z)];
}
function jadd(p1, p2) {
  if (p1[2] === 0n) return p2;
  if (p2[2] === 0n) return p1;
  const [x1, y1, z1] = p1, [x2, y2, z2] = p2;
  const z1z1 = mp(z1 * z1), z2z2 = mp(z2 * z2);
  const u1 = mp(x1 * z2z2), u2 = mp(x2 * z1z1);
  const s1 = mp(y1 * z2 * z2z2), s2 = mp(y2 * z1 * z1z1);
  if (u1 === u2) return s1 === s2 ? jdbl(p1) : [0n, 1n, 0n];
  const h = mp(u2 - u1), i = mp(4n * h * h), j = mp(h * i), r = mp(2n * (s2 - s1)), v = mp(u1 * i);
  const x3 = mp(r * r - j - 2n * v);
  return [x3, mp(r * (v - x3) - 2n * s1 * j), mp((mp((z1 + z2) * (z1 + z2)) - z1z1 - z2z2) * h)];
}
function twoMul(k1, p1, k2, p2) {
  const a = [p1[0], p1[1], 1n], b = [p2[0], p2[1], 1n], ab = jadd(a, b);
  let acc = [0n, 1n, 0n];
  for (let i = 255; i >= 0; i--) {
    acc = jdbl(acc);
    const x = (k1 >> BigInt(i)) & 1n, y = (k2 >> BigInt(i)) & 1n;
    if (x && y) acc = jadd(acc, ab); else if (x) acc = jadd(acc, a); else if (y) acc = jadd(acc, b);
  }
  return acc;
}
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
  const R = twoMul(md(z * w, N), G, md(r * w, N), Q);
  if (R[2] === 0n) return false;
  const zi = inv(R[2], P);
  return md(mp(R[0] * mp(zi * zi)), N) === r;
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

function roots(opts) {
  const memo = new Map();
  let down = null;
  const net = opts.blockRoot ? null : new B.Network(servers(opts.servers, "main"));
  const base = opts.blockRoot || ((h) => net.blockRoot(h));
  const fn = (h) => {
    if (!memo.has(h)) {
      if (down) return Promise.reject(down);
      if (memo.size >= MAX_HEIGHTS) return Promise.reject(new Error("too many different blocks to check in one go"));
      memo.set(h, Promise.resolve().then(() => base(h)).catch((e) => {
        if (!(e && e.status >= 400 && e.status < 500 && e.status !== 429) && !opts.blockRoot) down = new Error("stopped checking blocks after the coin servers failed; try again later");
        throw e;
      }));
    }
    return memo.get(h);
  };
  return fn;
}

export async function verifySeal(entry, opts = {}) {
  const out = { valid: false, address: null, ownership: "not proven", signature: "not included", timestamped: false, commitmentTimestamped: false, block: null, problems: [] };
  try {
    const net = netOf(opts.network ?? "main");
    if (!entry || typeof entry !== "object") throw new Error("pass a seal entry from a recovery kit");
    if (typeof entry.address !== "string" || entry.address.length > 100) throw new Error("the entry has no address");
    out.address = entry.address.toLowerCase();
    const prog = B.segwitDecode(B.NETWORKS[net].hrp, entry.address);
    if (!prog || prog.version !== 0 || prog.program.length !== 20) throw new Error("only native segwit v0 key-hash (bc1q) addresses can be sealed");
    const script = B.concat(Uint8Array.of(0x00, 0x14), prog.program);
    if (hexField(entry.scriptPubKey, "scriptPubKey").length !== 22 || entry.scriptPubKey !== B.hex(script)) throw new Error("the scriptPubKey does not match the address");
    const salt = hexField(entry.salt, "salt", 32);
    if (entry.message !== S.pactMessage(net, script, salt)) throw new Error("the message is not the PACT/v1 message for this address, network and salt");
    const commitment = hexField(entry.commitment, "commitment", 32);
    if (entry.bip322_full_signature != null) {
      const full = b64(entry.bip322_full_signature);
      if (full.length > 300) throw new Error("the proof transaction is too long");
      const pf = readProof(full);
      const spend = S.toSpend(script, S.messageHash(entry.message));
      if (B.hex(pf.prev.slice().reverse()) !== spend) throw new Error("the proof does not spend the BIP-322 to_spend transaction for this message and address");
      if (B.hex(B.hash160(pf.pub)) !== B.hex(prog.program)) throw new Error("the proof's public key does not belong to the address");
      const z = big(B.sighash({ version: 0, locktime: 0, inputs: [{ txid: spend, vout: 0, sequence: 0 }], outputs: [{ value: 0n, script: Uint8Array.of(0x6a) }] }, 0, prog.program, 0n));
      if (!verifyEcdsa(z, parseSig(pf.sig), point(pf.pub))) throw new Error("the BIP-322 signature does not verify");
      if (B.hex(S.pactCommitment(salt, full)) !== entry.commitment) throw new Error("the commitment does not match the salt and the signed proof");
      out.signature = "verified";
      out.ownership = "proven";
    }
    const tree = O.readFile(b64(entry.opentimestamps_file));
    if (B.hex(tree.msg) !== B.hex(commitment)) throw new Error("the timestamp file is for a different commitment");
    const base = opts.blockRoot || roots(opts);
    let unchecked = false;
    out.block = await O.verify(tree, (h) => Promise.resolve().then(() => base(h)).catch((e) => { if (!(e && e.status === 404) && !/no such block/.test(e && e.message)) unchecked = true; throw e; }));
    out.commitmentTimestamped = !!out.block;
    if (!out.block) out.problems.push(O.pending(tree) ? "the timestamp is not written into a Bitcoin block yet" : unchecked ? "the Bitcoin block could not be checked right now (coin servers unreachable, or too many blocks in one go); try again" : "no Bitcoin block confirms this timestamp");
    if (entry.bitcoin_block != null && out.block && entry.bitcoin_block !== out.block.height) out.problems.push(`the kit says block ${entry.bitcoin_block}, the timestamp proves block ${out.block.height}`);
    if (out.signature !== "verified") out.problems.push("the kit carries no signature, so nothing ties this timestamp to the address; rebuild the kit with includeSignatures: true from the words to prove ownership");
    out.timestamped = out.signature === "verified" && out.commitmentTimestamped;
    out.valid = out.timestamped && out.problems.length === 0;
  } catch (e) { out.problems.push(e.message); }
  return out;
}

export async function verifyKit(kit, opts = {}) {
  if (!kit || typeof kit !== "object" || kit.format !== KIT_FORMAT || !Array.isArray(kit.seals)) throw new Error("not an OPEQ Bitcoin recovery kit");
  const network = Object.keys(S.NETWORK_NAMES).find((k) => S.NETWORK_NAMES[k] === kit.network);
  if (!network) throw new Error("the kit names an unknown network");
  if (kit.seals.length > MAX_KIT) throw new Error(`the kit holds more than ${MAX_KIT} seals`);
  const blockRoot = roots(opts);
  const seen = new Set(), out = [];
  for (const e of kit.seals) {
    const a = e && typeof e.address === "string" ? e.address.toLowerCase() : "";
    if (seen.has(a)) { out.push({ valid: false, address: a, ownership: "not proven", signature: "not included", timestamped: false, commitmentTimestamped: false, block: null, problems: ["this address appears twice in the kit"] }); continue; }
    seen.add(a);
    out.push(await verifySeal(e, { network, blockRoot }));
  }
  return {
    network,
    seals: out,
    timestamped: out.length > 0 && out.every((x) => x.timestamped),
    commitmentsTimestamped: out.length > 0 && out.every((x) => x.commitmentTimestamped),
    valid: out.length > 0 && out.every((x) => x.valid),
  };
}

export function tripwireAddresses(network = "main") {
  const net = netOf(network);
  return { canaries: T.canaries(net).map((c) => ({ address: c.address, publicKey: c.pubHex, counter: c.ctr })), satoshiCoins: net === "main" ? T.EARLY.map(([txid, height]) => ({ txid, vout: 0, height })) : [] };
}
