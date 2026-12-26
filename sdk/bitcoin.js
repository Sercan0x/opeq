import * as B from "./src/lib/bitcoin.js";
import * as T from "./src/lib/tripwire.js";
import * as S from "./src/lib/seal.js";
import * as O from "./src/lib/ots.js";
import * as M from "./src/lib/mnemonic.js";
import { sha256 } from "./src/lib/sha256.js";
import { withLock } from "./src/lib/vaultstore.js";
import * as QVa from "./src/lib/qvault.js";
import * as Q4 from "./src/lib/qv4.js";
import * as L from "./src/lib/legacy.js";
import { txid as txidOf } from "./src/lib/quantum.js";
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

function percentNumber(v) {
  if (!Number.isFinite(v) || v <= 0 || v > 100) throw new Error("maxFeePercent must be above 0 and at most 100");
  return v;
}

function percent(v, what) {
  if (!Number.isFinite(v) || v <= 0 || v > 100) throw new Error(`${what} must be above 0 and at most 100`);
  return BigInt(Math.round(v * 100));
}

const LEVELS = Object.freeze({ standard: "v4c-88", strong: "v4c-96", test: "v4c-test", unit: "v4c-unit" });
const OLD_LEVELS = Object.freeze({ standard: "v4-88", strong: "v4-96", test: "v4-test", unit: "v4-unit" });
const LEVEL_OF = Object.freeze({ "v4-88": "standard", "v4-96": "strong", "v4-test": "test", "v4-unit": "unit", "v4c-88": "standard", "v4c-96": "strong", "v4c-test": "test", "v4c-unit": "unit" });
const BACKUP_FORMAT = "OPEQ quantum vault backup v1";
const KIT_KEEP = 24 * 3600 * 1000;
const MAX_PARTS = 10, MAX_VAULTS = 200, MAX_BACKUP = 2000000;
const KEEP = ["v", "id", "kind", "net", "firstIndex", "txid", "created", "recovered", "fee", "change", "steps", "inputs", "outputs", "mac", "kit", "wtx"];
const STEP_KEEP = ["k", "index", "vout", "amount", "slice", "fee", "hot", "hotIndex"];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const sentOf = (rec, k) => (rec.sent && rec.sent[k]) || null;

function cleanRecord(r) {
  if (!r || typeof r !== "object" || !Array.isArray(r.steps) || !r.steps.length || r.steps.length > MAX_PARTS || !Array.isArray(r.outputs) || !(Array.isArray(r.inputs) || r.recovered)) throw new Error("this is not an OPEQ vault backup");
  if (r && typeof r.kind === "string" && r.kind.startsWith("v3-")) throw new Error("this is a Maximum vault backup; the SDK handles Standard and Strong vaults only, so load it in the OPEQ wallet");
  if (typeof r.txid !== "string" || !/^[0-9a-f]{64}$/.test(r.txid) || !own(LEVEL_OF, r.kind) || typeof r.mac !== "string" || !r.kit || typeof r.kit !== "object") throw new Error("this is not an OPEQ vault backup");
  const out = {};
  for (const k of KEEP) if (own(r, k)) out[k] = r[k];
  out.steps = r.steps.map((st) => { const o = {}; for (const k of STEP_KEEP) if (st && own(st, k)) o[k] = st[k]; return o; });
  if (!Array.isArray(out.inputs)) out.inputs = [];
  return out;
}

function norm(rec) {
  if (!rec.wtx || typeof rec.wtx !== "object") rec.wtx = {};
  if (rec.kit) rec.solved = {};
  if (rec.kit && rec.status === "funded" && rec.steps.every((st) => rec.mined && rec.mined[st.k] && rec.gone && rec.gone[st.k] && Date.now() - rec.mined[st.k] > KIT_KEEP)) delete rec.kit;
  return rec;
}

const heldBy = (recs) => new Set(recs.flatMap((r) => [...r.steps.map((st) => st.hot), ...((r.status === "solving" || r.status === "sealed") && r.change ? [r.change] : [])]));

function vaultView(rec) {
  const parts = rec.steps.map((st) => {
    const sent = sentOf(rec, st.k);
    const state = rec.status === "funded" ? (sent ? (rec.mined && rec.mined[st.k] ? "mined" : "sent") : "locked") : rec.wtx[st.k] ? "solved" : "unsolved";
    return { part: st.k, amount: BigInt(st.amount), receive: BigInt(st.slice), fee: BigInt(st.fee), to: st.hot, state, txid: sent || rec.wtx[st.k] || null };
  });
  return { id: QVa.idOf(rec), level: LEVEL_OF[rec.kind], status: rec.status, lockTxid: rec.recovered ? null : rec.txid, recovered: !!rec.recovered, lockFee: BigInt(rec.fee || "0"), total: parts.reduce((n, p) => n + p.amount, 0n), lockSent: rec.lockSent || null, backedUp: !!rec.backedUp, sealed: !!rec.kit, parts };
}

class VaultBook {
  constructor(store, id) { this.store = store; this.id = id; this.list = []; }
  async load() {
    const r = await this.store.get(this.id);
    this.list = r && r.kind === "opeq-bitcoin-vaults" && Array.isArray(r.records) ? r.records.filter((x) => x && typeof x === "object" && Array.isArray(x.steps)).slice(0, MAX_VAULTS).map(norm) : [];
  }
  async flush() {
    if (typeof this.store.live === "function") this.store.live();
    await this.store.put({ id: this.id, kind: "opeq-bitcoin-vaults", v: 1, records: this.list });
  }
  get(id) { return this.list.find((r) => QVa.idOf(r) === id) || null; }
  put(rec) {
    const i = this.list.findIndex((r) => QVa.idOf(r) === QVa.idOf(rec));
    if (i < 0) {
      if (this.list.length >= MAX_VAULTS) this.list = this.list.filter((r) => !(r.status === "funded" && !r.kit && r.steps.every((st) => r.mined && r.mined[st.k])));
      if (this.list.length >= MAX_VAULTS) throw new Error(`a wallet keeps at most ${MAX_VAULTS} vaults`);
      this.list.push(rec);
    } else this.list[i] = rec;
  }
  drop(id) { this.list = this.list.filter((r) => QVa.idOf(r) !== id); }
}

export function cpuSolver({ batch = 4000 } = {}) {
  let job = null;
  return {
    kind: "cpu",
    load(b, tpl, amount) { job = { b, tpl, amount }; },
    async solve({ startNonce = 0, shouldStop = () => false, onProgress } = {}) {
      if (!job) throw new Error("load a vault part first");
      const t0 = Date.now();
      for (let n = startNonce; ; n += batch) {
        if (shouldStop()) return null;
        const sol = Q4.solve(job.b, job.tpl, job.amount, { startNonce: n, maxNonces: batch });
        if (sol) return sol;
        const tried = n + batch - startNonce;
        if (onProgress) onProgress({ tried, rate: tried / Math.max(0.001, (Date.now() - t0) / 1000) });
        await new Promise((r) => setTimeout(r, 0));
      }
    },
  };
}

export async function webgpuSolver() {
  if (typeof navigator === "undefined" || !navigator.gpu) throw new Error("WebGPU is not available here; use a browser with WebGPU, or pass your own solver");
  const { V4Gpu } = await import("./src/lib/qv4gpu.js");
  const g = await V4Gpu.create();
  return { kind: "webgpu", load: (b, tpl, amount) => g.load(b, tpl, amount), solve: (o) => g.solve(o), adapter: g.adapter };
}

export class BitcoinWallet {
  #w; #book; #vaults; #m; #chain; #busy = Promise.resolve(); #store; #closed = false; #solving = new Set();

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
      const vaults = new VaultBook(store, `qv:${net}:${wid}`);
      await vaults.load();
      out.#w = w;
      out.#book = book;
      out.#vaults = vaults;
      out.#m = Uint8Array.from(master);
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
        await this.#vaults.load();
        this.#w.sync();
        this.#w.reserved = QVa.reservedOutpoints(this.#vaults.list);
        this.#w.hold(heldBy(this.#vaults.list));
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

  async #trust(rec) {
    if (!(await QVa.verifyRecord(this.#m, rec))) throw new Error("this vault record is not signed by these words; nothing was signed or sent");
    for (const st of rec.steps) {
      const mine = Number.isSafeInteger(st.hotIndex) ? (await this.#w.key(0, st.hotIndex)).address === st.hot : !!(this.#w.view && this.#w.view.some((r) => r.address === st.hot));
      if (!mine) throw new Error("a vault part pays to an address that is not this wallet's; nothing was signed or sent");
    }
  }

  async #onChain(rec) {
    if (rec.recovered) return false;
    const st = rec.steps[0];
    const idx = Number.isSafeInteger(st.index) ? st.index : rec.firstIndex;
    const a = await this.#w.api.address(QVa.vaultAddress(this.#m, idx, rec.kind, rec.net), this.network === "main");
    return a.funded > 0;
  }

  async #kitChecked(rec) {
    const back = await QVa.open(rec.kit, this.#m);
    if (back.fundingTxid !== rec.txid || back.withdrawals.length !== rec.steps.length) throw new Error("the sealed withdrawals do not match this vault; nothing was sent");
    rec.steps.forEach((st) => {
      const w = back.withdrawals[st.k];
      if (!w || (rec.wtx[st.k] && w.txid !== rec.wtx[st.k])) throw new Error("the sealed withdrawals do not match this vault; nothing was sent");
      QVa.check(rec, this.#m, st.k, L.parseTx(L.unhex(w.hex)));
    });
    return back;
  }

  #rec(id) {
    if (typeof id !== "string" || !/^[0-9a-z:]{1,90}$/.test(id)) throw new Error("pass a vault id from vaults()");
    const rec = this.#vaults.get(id);
    if (!rec) throw new Error("no vault with this id in this wallet");
    return rec;
  }

  vaults() {
    return this.#one(async () => this.#vaults.list.map(vaultView));
  }

  prepareVault({ amount, parts = 1, level = "standard", feeRate, withdrawFeeRate, maxFeePercent = 5 } = {}) {
    return this.#one(async () => {
      const kind = own(LEVELS, level) ? LEVELS[level] : null;
      if (!kind) throw new Error("level must be standard, strong or test");
      if ((LEVEL_OF[kind] === "test" || LEVEL_OF[kind] === "unit") && this.network !== "signet") throw new Error("the test and unit levels are for the test network (signet) only");
      if (!Number.isSafeInteger(parts) || parts < 1 || parts > MAX_PARTS) throw new Error(`parts must be 1 to ${MAX_PARTS}`);
      const total = sats(amount);
      await this.#fresh();
      const market = await this.#w.api.feeRate();
      const rate = await this.#rate(feeRate);
      const wrate = withdrawFeeRate == null ? Math.max(2, market) : await this.#rate(withdrawFeeRate);
      const scan = await QVa.scanVaults(this.#w, this.#m, {});
      const next = this.#vaults.list.reduce((n, r) => Math.max(n, r.firstIndex + r.steps.length), 0);
      const first = Math.max(next, scan.maxUsed + 1);
      this.#live();
      const rec = await QVa.prepare(this.#w, { master: this.#m, firstIndex: first, kind, amount: total, tranches: parts, feeRate: rate, withdrawFeeRate: wrate });
      const fees = BigInt(rec.fee) + rec.steps.reduce((n, st) => n + BigInt(st.fee), 0n);
      if (fees * 10000n > total * percent(maxFeePercent, "maxFeePercent")) throw new Error(`the lock and withdrawal fees would be ${fees} sats, more than ${maxFeePercent}% of the amount; pass a higher maxFeePercent to accept it`);
      await QVa.signRecord(this.#m, rec);
      this.#vaults.put(norm(rec));
      await this.#vaults.flush();
      this.#w.reserved = QVa.reservedOutpoints(this.#vaults.list);
      this.#w.hold(heldBy(this.#vaults.list));
      return vaultView(rec);
    });
  }

  async solveVault(id, { solver, onProgress, signal } = {}) {
    if (!solver || typeof solver.load !== "function" || typeof solver.solve !== "function") throw new Error("pass a solver: await webgpuSolver() in a browser, cpuSolver() for the test level, or your own");
    if (onProgress != null && typeof onProgress !== "function") throw new Error("onProgress must be a function");
    if (typeof id !== "string") throw new Error("pass a vault id from vaults()");
    if (this.#solving.has(id)) throw new Error("this vault is already being solved");
    this.#solving.add(id);
    let first;
    try {
    first = await this.#one(async () => {
      const rec = this.#rec(id);
      if (rec.status !== "solving") return null;
      await this.#trust(rec);
      this.#vaults.put(rec);
      await this.#vaults.flush();
      return JSON.parse(JSON.stringify(rec));
    });
    } catch (e) { this.#solving.delete(id); throw e; }
    if (!first) { this.#solving.delete(id); return this.#one(async () => vaultView(this.#rec(id))); }
    try {
      for (const st of first.steps) {
        if (first.wtx[st.k]) continue;
        this.#live();
        if (signal && signal.aborted) return this.#one(async () => vaultView(this.#rec(id)));
        const b = QVa.vaultFor(this.#m, Number.isSafeInteger(st.index) ? st.index : first.firstIndex + st.k, first.kind);
        solver.load(b, QVa.template(first, st.k), BigInt(st.amount));
        const saved0 = first.progress && first.progress[st.k];
        const start = Number.isSafeInteger(saved0) && saved0 >= 0 && saved0 < 2 ** 50 ? saved0 : 0;
        let saved = Date.now();
        const sol = await solver.solve({
          startNonce: start,
          shouldStop: () => this.#closed || !!(signal && signal.aborted),
          onProgress: (p) => {
            if (onProgress) { try { onProgress({ part: st.k, parts: first.steps.length, tried: start + (p.tried || 0), rate: p.rate || 0 }); } catch {} }
            if (Date.now() - saved > 30000) { saved = Date.now(); const at = start + (p.tried || 0); this.#one(async () => { const r = this.#vaults.get(id); if (r && r.status === "solving") { r.progress = { ...(r.progress || {}), [st.k]: at }; await this.#vaults.flush(); } }).catch(() => {}); }
          },
        });
        if (!sol) return this.#one(async () => vaultView(this.#rec(id)));
        const tx = Q4.witness(b, sol);
        await this.#one(async () => {
          const rec = this.#rec(id);
          if (rec.status !== "solving") throw new Error("this vault changed while it was being solved");
          if (!(await QVa.verifyRecord(this.#m, rec))) throw new Error("this vault's record no longer matches its signature");
          QVa.check(rec, this.#m, st.k, tx);
          rec.solved = { ...(rec.solved || {}), [st.k]: await QVa.sealPart(this.#m, rec, st.k, QVa.hexOf(tx)) };
          rec.wtx = { ...(rec.wtx || {}), [st.k]: txidOf(tx) };
          await this.#vaults.flush();
        });
      }
      return await this.#one(async () => {
        const rec = this.#rec(id);
        if (rec.status !== "solving") return vaultView(rec);
        if (!rec.steps.every((st) => rec.wtx[st.k])) return vaultView(rec);
        rec.kit = await QVa.seal(rec, this.#m);
        rec.solved = {};
        delete rec.progress;
        if (rec.recovered) { rec.status = "funded"; rec.fundedAt = Date.now(); rec.withdrawn = {}; }
        else rec.status = "sealed";
        await this.#vaults.flush();
        return vaultView(rec);
      });
    } finally {
      this.#solving.delete(id);
    }
  }

  lockVault(id) {
    return this.#one(async () => {
      const rec = this.#rec(id);
      if (rec.status !== "sealed") throw new Error(rec.status === "funded" ? "this vault is already locked" : "solve every part before locking");
      await this.#fresh();
      await this.#trust(rec);
      if (await this.#onChain(rec)) {
        rec.status = "funded"; rec.fundedAt = rec.fundedAt || Date.now(); rec.withdrawn = rec.withdrawn || {};
        await this.#vaults.flush();
        return { txid: rec.txid, already: true, vault: vaultView(rec) };
      }
      await this.#kitChecked(rec);
      for (const st of rec.steps) {
        const idx = Number.isSafeInteger(st.index) ? st.index : rec.firstIndex + st.k;
        const a = await this.#w.api.address(QVa.vaultAddress(this.#m, idx, rec.kind, rec.net), this.network === "main");
        if (a.funded > 0) throw new Error("a vault address of this vault already received coins (the same words were used elsewhere); nothing was sent. Use findVaults() to take those coins out");
      }
      this.#w.reserved = new Set([...QVa.reservedOutpoints(this.#vaults.list)].filter((o) => !rec.inputs.some((i) => `${i.txid}:${i.vout}` === o)));
      const plan = await QVa.fundingPlan(this.#w, rec);
      const tx = this.#w.sign(plan);
      if (tx.txid !== rec.txid) throw new Error("the signed lock differs from the solved one; nothing was sent");
      rec.lockSent = Date.now();
      await this.#vaults.flush();
      await this.#book.flush();
      try { await this.#w.broadcast(tx, { private: false }); }
      catch (e) {
        if (e.refused && (await this.#w.api.status(tx.txid).then((k) => !k.known && k.definite, () => false))) { this.#w.forget(tx.txid); delete rec.lockSent; await this.#vaults.flush().catch(() => {}); await this.#book.flush().catch(() => {}); }
        throw e;
      }
      rec.status = "funded"; rec.fundedAt = Date.now(); rec.withdrawn = {};
      await this.#vaults.flush();
      await this.#book.flush().catch(() => {});
      this.#w.reserved = QVa.reservedOutpoints(this.#vaults.list);
      return { txid: tx.txid, fee: plan.fee, vault: vaultView(rec) };
    });
  }

  takeOut(id, part) {
    return this.#one(async () => {
      const rec = this.#rec(id);
      if (rec.status !== "funded") throw new Error("lock the vault before taking a part out");
      if (!Number.isSafeInteger(part) || part < 0 || part >= rec.steps.length) throw new Error(`part must be 0 to ${rec.steps.length - 1}`);
      if (sentOf(rec, part)) throw new Error("this part was already taken out; use checkVault() to follow it");
      if (!rec.kit) throw new Error("this vault has no sealed withdrawals here; load a backup or use findVaults()");
      await this.#trust(rec);
      const back = await this.#kitChecked(rec);
      const w = back.withdrawals[part];
      const vout = Number.isSafeInteger(rec.steps[part].vout) ? rec.steps[part].vout : part;
      const outpoint = `${rec.txid}:${vout}`;
      for (const r of this.#vaults.list) {
        if (r === rec) continue;
        r.steps.forEach((x, j) => { if (`${r.txid}:${Number.isSafeInteger(x.vout) ? x.vout : j}` === outpoint && sentOf(r, j)) throw new Error("this vault part was already taken out through another record of this wallet; use checkVault() on that one"); });
      }
      const known = await this.#w.api.status(w.txid).catch(() => ({ known: false }));
      if (!known.known) {
        if (await this.#w.api.outspent(rec.txid, vout, false, true).catch(() => { throw new Error("could not check whether this vault part is still locked; try again in a minute"); })) throw new Error("this vault part was already spent by another transaction (the same words may be used elsewhere); nothing was sent");
        const got = await this.#w.api.broadcast(w.hex);
        if (got !== w.txid) throw new Error("the network service reported a different transaction id");
      }
      rec.withdrawn = { ...(rec.withdrawn || {}), [part]: Date.now() };
      rec.sent = { ...(rec.sent || {}), [part]: w.txid };
      await this.#vaults.flush();
      const st = rec.steps[part];
      return { txid: w.txid, to: st.hot, amount: BigInt(st.slice), fee: BigInt(st.fee) };
    });
  }

  checkVault(id) {
    return this.#one(async () => {
      const rec = this.#rec(id);
      const out = [];
      for (const st of rec.steps) {
        const sent = sentOf(rec, st.k);
        if (!sent) { out.push({ part: st.k, state: rec.status === "funded" ? "locked" : rec.status }); continue; }
        if (rec.mined && rec.mined[st.k]) {
          if (!(rec.gone && rec.gone[st.k])) { const vout = Number.isSafeInteger(st.vout) ? st.vout : st.k; if (await this.#w.api.outspent(rec.txid, vout, true).catch(() => false)) rec.gone = { ...(rec.gone || {}), [st.k]: true }; }
          out.push({ part: st.k, state: "mined", txid: sent });
          continue;
        }
        const s = await this.#w.api.status(sent, true).catch(() => ({ known: false }));
        if (s.known && s.confirmed) {
          rec.mined = { ...(rec.mined || {}), [st.k]: Date.now() };
          const vout = Number.isSafeInteger(st.vout) ? st.vout : st.k;
          if (await this.#w.api.outspent(rec.txid, vout, true).catch(() => false)) rec.gone = { ...(rec.gone || {}), [st.k]: true };
          out.push({ part: st.k, state: "mined", txid: sent });
        }
        else out.push({ part: st.k, state: s.known ? "sent" : "unknown", txid: sent });
      }
      norm(rec);
      await this.#vaults.flush();
      return out;
    });
  }

  resendPart(id, part) {
    return this.#one(async () => {
      const rec = this.#rec(id);
      const sent = rec.status === "funded" && Number.isSafeInteger(part) ? sentOf(rec, part) : null;
      if (!sent) throw new Error("this part was not taken out");
      const s = await this.#w.api.status(sent).catch(() => ({ known: false, definite: false }));
      if (s.known) throw new Error("the network still knows this withdrawal; nothing to resend");
      if (!s.definite) throw new Error("could not reach the Bitcoin servers; try again in a minute");
      if (!rec.kit) throw new Error("the sealed withdrawal is no longer here; load a backup to send it again");
      await this.#trust(rec);
      const w = (await this.#kitChecked(rec)).withdrawals[part];
      if (w.txid !== sent) throw new Error("the sealed withdrawal does not match this vault part");
      const got = await this.#w.api.broadcast(w.hex);
      if (got !== w.txid) throw new Error("the network service reported a different transaction id");
      return { txid: w.txid };
    });
  }

  cancelVault(id, { force = false } = {}) {
    return this.#one(async () => {
      const rec = this.#rec(id);
      if (this.#solving.has(id)) throw new Error("stop solving this vault first");
      if (rec.status === "funded") throw new Error("these coins are locked in the vault; take the parts out instead");
      if (await this.#onChain(rec)) {
        rec.status = "funded"; rec.fundedAt = rec.fundedAt || Date.now(); rec.withdrawn = rec.withdrawn || {};
        await this.#vaults.flush();
        throw new Error("these coins are already locked in the vault, so it cannot be cancelled; take the parts out instead");
      }
      if (rec.lockSent && force !== true) throw new Error("this vault's lock was sent before and no server knows it now; if a miner still holds it the coins can still land in the vault. Pass force: true to cancel anyway");
      this.#vaults.drop(id);
      await this.#vaults.flush();
      this.#w.reserved = QVa.reservedOutpoints(this.#vaults.list);
      return { cancelled: id };
    });
  }

  findVaults({ maxFeePercent = 10, levels } = {}) {
    return this.#one(async () => {
      let kinds;
      if (levels != null) {
        if (!Array.isArray(levels) || !levels.length || levels.some((l) => !own(LEVELS, l))) throw new Error("levels must list standard, strong, test or unit");
        kinds = levels.flatMap((l) => [LEVELS[l], OLD_LEVELS[l]]);
      }
      await this.#fresh();
      const known = new Set();
      for (const r of this.#vaults.list) if (r.kit || r.status === "solving" || r.status === "sealed") r.steps.forEach((st, k) => known.add(`${r.txid}:${Number.isSafeInteger(st.vout) ? st.vout : k}`));
      const scan = await QVa.scanVaults(this.#w, this.#m, { known, kinds });
      const skipped = scan.skipped.map((p) => ({ address: p.address, value: p.value, why: p.why }));
      const parts = [];
      for (const p of scan.found) {
        try { await QVa.verifyFound(this.#w, this.#m, p); parts.push(p); } catch (e) { skipped.push({ address: p.address, value: p.value, why: e.message }); }
      }
      const market = Math.max(2, await this.#w.api.feeRate());
      const hot = parts.length ? this.#w.freshMany(0, parts.length) : [];
      const added = [];
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const cap = Math.floor((Number(p.value) * (percentNumber(maxFeePercent) / 100)) / Q4.WITHDRAW_VBYTES);
        if (cap < 1) { skipped.push({ address: p.address, value: p.value, why: "too small to pay its withdrawal fee" }); continue; }
        try {
          const r = QVa.recovered(this.#w, this.#m, p, hot[i].address, Math.min(market, cap), Number.isSafeInteger(hot[i].index) ? hot[i].index : null);
          await QVa.signRecord(this.#m, r);
          this.#vaults.put(norm(r));
          added.push(vaultView(r));
        } catch (e) { skipped.push({ address: p.address, value: p.value, why: e.message }); }
      }
      await this.#vaults.flush();
      this.#w.hold(heldBy(this.#vaults.list));
      return { found: added, skipped };
    });
  }

  exportVault(id) {
    return this.#one(async () => {
      const rec = this.#rec(id);
      if (!rec.kit) throw new Error("this vault has no sealed withdrawals to back up yet");
      await this.#trust(rec);
      const keep = {};
      for (const k of KEEP) if (own(rec, k)) keep[k] = rec[k];
      rec.backedUp = Date.now();
      await this.#vaults.flush();
      return JSON.stringify({ format: BACKUP_FORMAT, network: rec.net, created: new Date().toISOString(), record: keep }, null, 2);
    });
  }

  importVault(backup) {
    return this.#one(async () => {
      if (typeof backup !== "string" || backup.length > MAX_BACKUP) throw new Error("pass the backup file's text");
      let file;
      try { file = JSON.parse(backup); } catch { throw new Error("this is not an OPEQ vault backup"); }
      if (!file || file.format !== BACKUP_FORMAT) throw new Error("this is not an OPEQ vault backup");
      const rec = cleanRecord(file.record);
      if (rec.net !== this.network || file.network !== this.network) throw new Error(`this backup is for ${file.network === "main" ? "Bitcoin mainnet" : "a test network"}, not this wallet's network`);
      let signed = false;
      try { signed = await QVa.verifyRecord(this.#m, rec); } catch { signed = false; }
      if (!signed) throw new Error("this backup is not signed by these words");
      await this.#fresh();
      await this.#trust(rec);
      rec.wtx = {};
      const back = await this.#kitChecked(rec);
      rec.wtx = Object.fromEntries(back.withdrawals.map((w, k) => [k, w.txid]));
      rec.solved = {}; rec.withdrawn = {}; rec.sent = {};
      const have = this.#vaults.get(QVa.idOf(rec));
      if (have && (have.kit || have.status !== "solving")) return { already: true, vault: vaultView(have) };
      const mine = new Set(rec.steps.map((st, k) => `${rec.txid}:${Number.isSafeInteger(st.vout) ? st.vout : k}`));
      for (const r of this.#vaults.list.slice()) {
        if (r === have) continue;
        const overlap = r.steps.some((st, j) => mine.has(`${r.txid}:${Number.isSafeInteger(st.vout) ? st.vout : j}`));
        if (!overlap) continue;
        if (rec.recovered || !r.recovered) throw new Error("this vault is already in this wallet under another record; this backup is not needed");
        if (r.steps.some((st, j) => sentOf(r, j))) throw new Error("a part of this vault was already taken out through a vault found from the words; this backup is not needed");
        if (this.#solving.has(QVa.idOf(r))) throw new Error("a part of this vault is being solved again right now; stop that first");
        this.#vaults.drop(QVa.idOf(r));
      }
      rec.status = rec.recovered || (await this.#onChain(rec)) ? "funded" : "sealed";
      if (rec.status === "funded") rec.fundedAt = Date.now();
      this.#vaults.put(norm(rec));
      await this.#vaults.flush();
      this.#w.reserved = QVa.reservedOutpoints(this.#vaults.list);
      this.#w.hold(heldBy(this.#vaults.list));
      return { already: false, vault: vaultView(rec) };
    });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    const done = () => {
      if (this.#w) this.#w.wipe();
      if (this.#m) this.#m.fill(0);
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
