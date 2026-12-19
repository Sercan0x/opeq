import { installLocks } from "./locks.js";
import * as M from "./src/lib/mnemonic.js";
import * as P from "./src/lib/protocol.js";
import * as W from "./src/lib/wots.js";
import * as E from "./src/lib/evmwots.js";
import { Engine, signedLeaf, EXEC_LIMIT } from "./src/lib/engine.js";
import { localCompute } from "./src/lib/compute.js";
import { EvmChain, EvmRpc, checkAddress, parseUnits, formatUnits } from "./src/lib/evmwallet.js";
import { MemoryStore, IdbStore } from "./src/lib/vaultstore.js";
import { Rpc, pubkey, b58encode, b58decode, eq, hex, unhex, isOnCurve } from "./src/lib/solana.js";
import { sha256 } from "./src/lib/sha256.js";
import { hexToBytes, bytesToHex } from "./src/lib/evmtx.js";
import { feePayer } from "./src/feekey.js";
import * as A from "./src/lib/agent.js";
import * as AE from "./src/lib/agentevm.js";
import { BitcoinWallet } from "./bitcoin.js";

installLocks();

export const VERSION = "0.4.3";

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ program: "HL598vrersxS5AUUV6NyzHgpSyK31xAmqMsqUhxzeKm8", genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" }),
  devnet: Object.freeze({ program: "424ckcA6GGswYmQbrGjQmzdfhk4G9eB2zD1gK8xLw7sN", genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" }),
});

export const EVM_CHAINS = Object.freeze({
  1: Object.freeze({ chainId: 1, name: "Ethereum", symbol: "ETH", explorer: "https://etherscan.io" }),
  8453: Object.freeze({ chainId: 8453, name: "Base", symbol: "ETH", explorer: "https://basescan.org" }),
  42161: Object.freeze({ chainId: 42161, name: "Arbitrum", symbol: "ETH", explorer: "https://arbiscan.io" }),
  4663: Object.freeze({ chainId: 4663, name: "Robinhood Chain", symbol: "ETH", explorer: "https://robinhoodchain.blockscout.com" }),
  57073: Object.freeze({ chainId: 57073, name: "Ink", symbol: "ETH", explorer: "https://explorer.inkonchain.com" }),
  5042: Object.freeze({ chainId: 5042, name: "Arc", symbol: "USDC", explorer: "https://explorer.arc.io" }),
  56: Object.freeze({ chainId: 56, name: "BNB Chain", symbol: "BNB", explorer: "https://bscscan.com" }),
  99901: Object.freeze({ chainId: 99901, name: "Elysium", symbol: "HYPE", explorer: "https://elysium.kinetiq.xyz" }),
  84532: Object.freeze({ chainId: 84532, name: "Base Sepolia", symbol: "ETH", explorer: "https://sepolia.basescan.org" }),
  5042002: Object.freeze({ chainId: 5042002, name: "Arc Testnet", symbol: "USDC", explorer: "https://testnet.arcscan.app" }),
  31337: Object.freeze({ chainId: 31337, name: "Local", symbol: "ETH", explorer: "" }),
});

const MAX_PRIORITY = 100000;
const enc = new TextEncoder();
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
const httpsUrl = (u, what) => {
  let x;
  try { x = new URL(u); } catch { throw new Error(`${what} must be an https URL`); }
  if (x.protocol !== "https:" && !(x.protocol === "http:" && LOCAL.has(x.hostname))) throw new Error(`${what} must be an https URL (plain http only for localhost)`);
  return u;
};
const differ = (a, b, what) => {
  if (new URL(a).host.toLowerCase() === new URL(b).host.toLowerCase()) throw new Error(`${what} must be a different provider from the main RPC, or the second check means nothing`);
};
const U64 = 1n << 64n, U256 = 1n << 256n;
const amount = (v, what, max, min = 0n) => {
  let n;
  if (typeof v === "bigint") n = v;
  else if (typeof v === "number" && Number.isSafeInteger(v)) n = BigInt(v);
  else if (typeof v === "string" && /^[0-9]+$/.test(v)) n = BigInt(v);
  else throw new Error(`${what} must be a whole number in base units (bigint, integer or digit string)`);
  if (n < min || n >= max) throw new Error(`${what} is out of range`);
  return n;
};
const key = (k) => (typeof k === "string" ? pubkey(k) : k instanceof Uint8Array && k.length === 32 ? k : (() => { throw new Error("a Solana address must be base58 text or 32 bytes"); })());
const bytes = (d) => {
  if (d == null) return new Uint8Array(0);
  if (d instanceof Uint8Array) return new Uint8Array(d);
  if (typeof d === "string") {
    if (!/^(0x)?([0-9a-fA-F]{2})*$/.test(d)) throw new Error("hex data must have an even number of hex digits");
    return hexToBytes(d.startsWith("0x") ? d : "0x" + d);
  }
  if (Array.isArray(d) && d.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return Uint8Array.from(d);
  throw new Error("data must be a Uint8Array, a Buffer, a hex string or an array of bytes 0-255");
};

export function newWords() {
  const m = M.newMaster();
  try { return M.toWords(m).join(" "); } finally { m.fill(0); }
}

const text = (w) => (Array.isArray(w) ? w.join(" ") : String(w));

export function checkWords(words) {
  M.fromWords(text(words)).fill(0);
  return true;
}

function toInner(ix, wallet) {
  let out;
  if (Array.isArray(ix)) out = [key(ix[0]), ix[1].map(([k, s, w]) => [key(k), s === true, w === true]), bytes(ix[2])];
  else if (ix && ix.programId && Array.isArray(ix.keys)) out = [key(ix.programId), ix.keys.map((m) => [key(m.pubkey), m.isSigner === true, m.isWritable === true]), bytes(ix.data)];
  else throw new Error("an instruction needs programId, keys and data");
  for (const [k, signer] of out[1]) if (signer && !eq(k, wallet)) throw new Error("only the OPEQ account itself can sign inside an instruction; nothing was signed");
  return out;
}

function priceFor(rpc) {
  return async (cuLimit, keys) => {
    try {
      const recent = await rpc.call("getRecentPrioritizationFees", [keys.slice(0, 128).map(b58encode)]);
      if (!Array.isArray(recent)) return 0;
      const fees = recent.slice(0, 300).map((x) => x && x.prioritizationFee).filter((f) => Number.isSafeInteger(f) && f >= 0).sort((a, b) => a - b);
      if (!fees.length) return 0;
      return Math.max(0, Math.min(fees[Math.floor(fees.length * 0.75)], Math.floor((MAX_PRIORITY * 1e6) / cuLimit)));
    } catch { return 0; }
  };
}

const INSPECT = Symbol.for("nodejs.util.inspect.custom");
const hide = (o, name, value) => Object.defineProperty(o, name, { value, writable: true, enumerable: false, configurable: false });
const checkPassword = (p) => { if (typeof p !== "string" || p.length < 8) throw new Error("use a password of at least 8 characters"); };

export class Vault {
  constructor({ rpcUrl, network = "mainnet", program, genesis, store, compute = localCompute, checkRpcUrl } = {}) {
    const net = NETWORKS[network];
    if (!net && !(program && genesis)) throw new Error("network must be mainnet or devnet, or pass program and genesis");
    if (!store) throw new Error("pass a store: FileStore.open(dir) in Node, IdbStore in a browser, MemoryStore for tests");
    httpsUrl(rpcUrl, "rpcUrl");
    if (network === "mainnet" && !checkRpcUrl) throw new Error("pass checkRpcUrl: a second Solana RPC from another provider. OPEQ uses it to confirm that a transaction can no longer land before it reuses anything");
    if (checkRpcUrl) { httpsUrl(checkRpcUrl, "checkRpcUrl"); differ(rpcUrl, checkRpcUrl, "checkRpcUrl"); }
    this.cfg = { rpcUrl, checkRpcUrl, program: program || net.program, genesis: genesis || net.genesis, compute };
    this.store = store;
    this.engine = this.newEngine();
    this.rpc = this.engine.rpc;
  }

  newEngine() {
    const rpc = new Rpc(this.cfg.rpcUrl);
    const e = new Engine({ rpc, program: this.cfg.program, store: this.store, compute: this.cfg.compute, payer: null });
    e.genesis = this.cfg.genesis;
    e.maxPriority = MAX_PRIORITY;
    e.priceFor = priceFor(rpc);
    if (this.cfg.checkRpcUrl) e.refRpc = new Rpc(this.cfg.checkRpcUrl);
    return e;
  }

  async create(password, progress) {
    checkPassword(password);
    const { record, words } = await this.engine.create(password, progress);
    await this.engine.save(record);
    return { id: record.id, words: words.join(" ") };
  }

  async recover(words, password, progress) {
    checkPassword(password);
    await this.engine.checkCluster();
    const rec = await this.engine.recover(text(words), password, progress, null);
    const old = await this.store.get(rec.id);
    if (old) throw new Error("this wallet is already in the store; open it instead");
    await this.engine.save(rec);
    return { id: rec.id, active: rec.active };
  }

  async list() {
    return (await this.store.all()).filter((r) => r.v === 1 && r.program === b58encode(this.engine.program)).map((r) => ({ id: r.id, epoch: r.epoch, nextLeaf: r.next_leaf, active: r.active }));
  }

  async open(id, password) {
    const record = await this.store.get(id);
    if (!record) throw new Error("no wallet with that id in this store");
    if (record.v !== 1 || typeof record.program !== "string") throw new Error("that record is not an OPEQ Solana wallet");
    const engine = this.newEngine();
    const session = await engine.unlock(record, password);
    return new Account(this, engine, session);
  }
}

export class Account {
  constructor(vault, engine, session) {
    hide(this, "vault", vault);
    hide(this, "e", engine);
    hide(this, "s", session);
    hide(this, "payer", null);
    hide(this, "chains", new Map());
    this.id = session.id;
    this.address = session.id;
  }

  toJSON() { return { id: this.id, address: this.address }; }
  [INSPECT]() { return `Account { address: '${this.address}' }`; }

  live() { if (!this.s) throw new Error("this account is closed"); }

  async feeKey() {
    this.live();
    if (!this.payer) this.payer = await feePayer(this.s.master, this.e.program);
    this.e.payer = this.payer;
    return this.payer.address;
  }

  async use() {
    await this.feeKey();
    return this.s;
  }

  async status() {
    this.live();
    const st = await this.s.status();
    return {
      state: st.state,
      epoch: st.r.epoch,
      nextLeaf: Math.max(st.r.next_leaf, st.st ? st.st.next : 0),
      keysLeft: st.st ? Math.max(0, EXEC_LIMIT - Math.max(st.r.next_leaf, st.st.next)) : EXEC_LIMIT,
    };
  }

  async balance() {
    this.live();
    return this.e.rpc.balance(this.s.wallet);
  }

  async activate() {
    await this.use();
    return this.e.init(await this.s.load());
  }

  async send(to, lamports, progress) {
    const n = amount(lamports, "lamports", U64, 1n);
    return (await this.use()).sendSol(key(to), n, progress);
  }

  async execute(instructions, { computeUnits = 400000, progress } = {}) {
    if (!Array.isArray(instructions) || !instructions.length) throw new Error("pass at least one instruction");
    if (!Number.isInteger(computeUnits) || computeUnits < 1 || computeUnits > 1400000) throw new Error("computeUnits must be a whole number from 1 to 1,400,000");
    this.live();
    const inner = instructions.map((ix) => toInner(ix, this.s.wallet));
    return (await this.use()).exec(inner, computeUnits, progress);
  }

  async rekey(progress) {
    return (await this.use()).rekey(progress);
  }

  async agentAllowance(mint) {
    this.live();
    const m = A.readMint(await this.e.rpc.account(key(mint)));
    const acc = await this.e.rpc.account(A.ataOf(this.s.wallet, key(mint), m.program));
    if (!acc) return { agent: null, allowance: 0n, balance: 0n };
    const t = A.readTokenAccount(acc);
    return { agent: t.delegate ? b58encode(t.delegate) : null, allowance: t.delegate ? t.delegatedAmount : 0n, balance: t.amount };
  }

  async allowAgent(agent, mint, limit, progress) {
    this.live();
    const who = key(agent), mk = key(mint), n = amount(limit, "limit", U64, 1n);
    if (eq(who, this.s.wallet)) throw new Error("the agent key must not be the OPEQ account itself");
    if (!isOnCurve(who)) throw new Error("the agent must be an ordinary key that can sign, not a program address");
    if (b58encode(who) === await this.feeKey()) throw new Error("the agent key must not be the fee key");
    const m = A.readMint(await this.e.rpc.account(mk));
    const source = A.ataOf(this.s.wallet, mk, m.program);
    const t = A.readTokenAccount(await this.e.rpc.account(source));
    if (!eq(t.owner, this.s.wallet)) throw new Error("the token account is not owned by this OPEQ account");
    const previous = t.delegate && !eq(t.delegate, who) ? b58encode(t.delegate) : null;
    const result = await (await this.use()).exec([A.approveIx(m.program, source, mk, who, this.s.wallet, n, m.decimals)], 400000, progress);
    return { result, agent: b58encode(who), limit: n, replaced: previous };
  }

  async revokeAgent(mint, progress) {
    this.live();
    const mk = key(mint);
    const m = A.readMint(await this.e.rpc.account(mk));
    const source = A.ataOf(this.s.wallet, mk, m.program);
    const t = A.readTokenAccount(await this.e.rpc.account(source));
    const result = await (await this.use()).exec([A.revokeIx(m.program, source, this.s.wallet)], 400000, progress);
    return { result, revoked: t.delegate ? b58encode(t.delegate) : null };
  }

  async useHere(progress) {
    return (await this.use()).takeover(progress);
  }

  words() {
    this.live();
    return this.s.words().join(" ");
  }

  async evm(chainId, { rpcUrl, checkUrl } = {}) {
    this.live();
    const meta = EVM_CHAINS[chainId];
    if (!meta) throw new Error(`chain ${chainId} is not an OPEQ network`);
    httpsUrl(rpcUrl, "rpcUrl");
    if (!checkUrl && chainId !== 31337) throw new Error("pass checkUrl: a second, independent RPC for this chain. OPEQ compares both before it signs");
    if (checkUrl) { httpsUrl(checkUrl, "checkUrl"); differ(rpcUrl, checkUrl, "checkUrl"); }
    const raw = sha256(enc.encode("opeq/evm/records/v1"), this.s.master);
    let macKey;
    try { macKey = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }
    finally { raw.fill(0); }
    const c = new EvmChain({
      chain: { ...meta, rpc: rpcUrl, check: checkUrl || null },
      store: this.vault.store, macKey, legacyMac: this.s.macKey, vaultId: this.s.id,
      master: this.s.master.slice(), compute: this.e.compute,
    });
    await c.loadIdentity(null);
    const tail = `:evm:${c.id}:${c.account}`;
    const other = (await this.vault.store.all()).find((r) => r && typeof r.id === "string" && r.id.endsWith(tail) && r.id !== c.key);
    if (other) {
      c.master.fill(0);
      throw new Error("these words already use this EVM account under another wallet record in this store (for example opened on another Solana network). Use that one: two records would keep two separate one-time key counters for the same account");
    }
    const a = new EvmAccount(c);
    this.chains.set(a, true);
    return a;
  }

  async bitcoin({ network = "main", servers } = {}) {
    this.live();
    const net = network === "mainnet" ? "main" : network;
    if (!this.btc) hide(this, "btc", new Map());
    const want = JSON.stringify(servers ?? null);
    if (this.btc.has(net)) {
      const hit = this.btc.get(net);
      if (hit.servers !== want) throw new Error("this account already opened its Bitcoin wallet with other servers; close the account to change them");
      return hit.job;
    }
    const job = BitcoinWallet.fromMaster(this.s.master, { network: net, store: this.vault.store, servers }).then((b) => {
      if (!this.s) { b.close(); throw new Error("this account is closed"); }
      this.chains.set(b, true);
      return b;
    });
    this.btc.set(net, { job, servers: want });
    job.catch(() => { if (this.btc) this.btc.delete(net); });
    return job;
  }

  close() {
    for (const a of this.chains.keys()) a.close();
    this.chains.clear();
    if (this.btc) this.btc.clear();
    if (this.s) {
      this.s.master.fill(0);
      if (this.s.macRaw instanceof Uint8Array) this.s.macRaw.fill(0);
      this.s = null;
    }
    this.e.payer = null;
    this.payer = null;
  }
}

export class EvmAccount {
  constructor(chain) {
    hide(this, "c", chain);
    this.chainId = chain.id;
    this.address = chain.account;
    this.feeAddress = chain.feeAddress;
  }

  toJSON() { return { chainId: this.chainId, address: this.address, feeAddress: this.feeAddress }; }
  [INSPECT]() { return `EvmAccount { chainId: ${this.chainId}, address: '${this.address}' }`; }

  live() { if (!this.c) throw new Error("this EVM account is closed"); }

  async status() {
    this.live();
    const s = await this.c.status();
    return { state: s.state, balance: s.bal, feeBalance: s.feeBal, keysLeft: s.left };
  }

  async setup(progress, step) {
    this.live();
    const s = await this.c.setup(progress, step);
    return s.state;
  }

  async execute(calls, onHash) {
    this.live();
    if (!Array.isArray(calls) || !calls.length) throw new Error("pass at least one call");
    const norm = calls.map((x) => {
      if (!x || typeof x !== "object") throw new Error("each call needs to, value and data");
      return { to: checkAddress(x.to), value: x.value == null ? 0n : amount(x.value, "value", U256), data: bytes(x.data) };
    });
    return this.c.execute(norm, onHash);
  }

  async send(to, wei, onHash) {
    return this.execute([{ to, value: amount(wei, "wei", U256, 1n) }], onHash);
  }

  async agentAllowance(agent, token) {
    this.live();
    return AE.readAllowance(this.c.rpc, checkAddress(token), this.address, checkAddress(agent));
  }

  async allowAgent(agent, token, limit, onHash) {
    this.live();
    const a = checkAddress(agent), t = checkAddress(token), v = amount(limit, "limit", 1n << 255n, 1n);
    if (a === this.address || a === this.feeAddress) throw new Error("the agent must be a separate key, not this account or its gas key");
    if ((await this.c.rpc.code(a)) !== "0x") throw new Error("the agent must be an ordinary address that can sign, not a contract or an EIP-7702 account");
    const previous = await AE.readAllowance(this.c.rpc, t, this.address, a);
    const calls = [];
    if (previous > 0n) { const z = AE.approveCall(t, a, 0n); calls.push({ to: z.to, value: 0n, data: z.data }); }
    const call = AE.approveCall(t, a, v);
    calls.push({ to: call.to, value: 0n, data: call.data });
    const result = await this.c.execute(calls, onHash);
    return { result, agent: a, limit: v, previous };
  }

  async revokeAgent(agent, token, onHash) {
    this.live();
    const a = checkAddress(agent), t = checkAddress(token);
    const call = AE.approveCall(t, a, 0n);
    return { result: await this.c.execute([{ to: call.to, value: 0n, data: call.data }], onHash) };
  }

  async rekey(progress, onHash) {
    this.live();
    return this.c.rekey(progress, onHash);
  }

  async useHere(progress, onHash) {
    this.live();
    return this.c.takeover(progress, onHash);
  }

  close() {
    if (!this.c) return;
    this.c.master.fill(0);
    this.c.fee = 0n;
    this.c = null;
  }
}

const AGENT_TOKEN = Symbol("agent key");

export class AgentKey {
  #key;
  #secret;
  #pub;

  constructor(token, pub, key, secret) {
    if (token !== AGENT_TOKEN) throw new Error("use AgentKey.generate() or AgentKey.fromSecret()");
    this.#pub = Uint8Array.from(pub);
    this.address = b58encode(pub);
    this.#key = key;
    this.#secret = secret;
    Object.freeze(this);
  }

  static async generate() {
    return AgentKey.fromSecret(crypto.getRandomValues(new Uint8Array(32)));
  }

  static async fromSecret(secret) {
    const s = typeof secret === "string" ? hexToBytes(secret.startsWith("0x") ? secret : "0x" + secret) : Uint8Array.from(secret);
    if (s.length !== 32) throw new Error("an agent secret is 32 bytes");
    const pkcs8 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...s]);
    try {
      const probe = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
      const jwk = await crypto.subtle.exportKey("jwk", probe);
      const pub = Uint8Array.from(atob(jwk.x.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (jwk.x.length % 4)) % 4)), (c) => c.charCodeAt(0));
      const k = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
      return new AgentKey(AGENT_TOKEN, pub, k, s);
    } finally { pkcs8.fill(0); }
  }

  get pub() { return this.#pub.slice(); }

  async sign(message) { return new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, this.#key, message)); }

  secretHex() { return bytesToHex(this.#secret).slice(2); }

  toJSON() { return { address: this.address }; }
  [INSPECT]() { return `AgentKey { address: '${this.address}' }`; }
}

export async function payX402({ rpcUrl, requirements, agent, owner, asset, maxAmount, resource }) {
  httpsUrl(rpcUrl, "rpcUrl");
  if (!(agent instanceof AgentKey)) throw new Error("agent must be an AgentKey");
  if (asset == null) throw new Error("pass asset: the token mint this agent pays with");
  const cap = amount(maxAmount, "maxAmount", U64, 1n);
  const rpc = new Rpc(rpcUrl);
  const genesis = await rpc.call("getGenesisHash", []);
  if (typeof genesis !== "string") throw new Error("the RPC did not return its network");
  const r = await A.x402Payment({ rpc, requirements, agent, owner: key(owner), resource, maxAmount: cap, asset: key(asset), genesis });
  return { ...r, header: A.encodePaymentHeader(r.payload) };
}


export const EvmAgentKey = AE.EvmAgentKey;

export async function pullForAgent({ rpcUrl, chainId, agent, token, owner, amount: value, onHash }) {
  httpsUrl(rpcUrl, "rpcUrl");
  if (!EVM_CHAINS[chainId]) throw new Error(`chain ${chainId} is not an OPEQ network`);
  return AE.pullFromOwner({ rpc: new EvmRpc(rpcUrl), chainId, agent, token: checkAddress(token), owner: checkAddress(owner), value: amount(value, "amount", U256, 1n), onHash });
}

export async function payX402Evm({ rpcUrl, chainId, requirements, agent, asset, maxAmount, resource, payTo, pullFrom, onHash }) {
  httpsUrl(rpcUrl, "rpcUrl");
  if (!EVM_CHAINS[chainId]) throw new Error(`chain ${chainId} is not an OPEQ network`);
  if (asset == null) throw new Error("pass asset: the token contract this agent pays with");
  const r = await AE.x402EvmPayment({ rpc: new EvmRpc(rpcUrl), chainId, requirements, agent, asset: checkAddress(asset), maxAmount: amount(maxAmount, "maxAmount", U256, 1n), resource, payTo: payTo == null ? undefined : checkAddress(payTo), pullFrom: pullFrom == null ? undefined : checkAddress(pullFrom), onHash });
  return { ...r, header: AE.encodeHeader(r.payload) };
}

export function solanaAccountFor(pubSeed, root, network = "mainnet") {
  const program = pubkey(NETWORKS[network].program);
  const aid = P.accountId(bytes(pubSeed), bytes(root));
  return { id: hex(aid), wallet: b58encode(P.walletPda(aid, program).key), state: b58encode(P.statePda(aid, program).key) };
}

const exact = (v, n) => { const b = bytes(v); if (b.length !== n) throw new Error("wrong length"); return b; };

function solanaShapeOk(d, keys, program, aid) {
  const pathEnd = P.SIG_OFF + W.SIG_LEN + W.PATH_LEN;
  if (d.length < pathEnd || d[0] !== P.IX_EXEC) return true;
  const leaf = (d[1] | (d[2] << 8) | (d[3] << 16) | (d[4] << 24)) >>> 0;
  if (leaf >= P.EXEC_LEAF_LIMIT) return false;
  const prog = b58encode(program), wallet = b58encode(P.walletPda(aid, program).key);
  let o = pathEnd;
  const count = d[o++];
  for (let k = 0; k < count; k++) {
    if (o + 2 > d.length || d[o] >= keys.length || keys[d[o]] === prog) return false;
    o++;
    const ml = d[o++];
    for (let j = 0; j < ml; j++) {
      if (o + 2 > d.length || d[o] >= keys.length) return false;
      const key = keys[d[o++]], fl = d[o++];
      if (fl & ~(P.F_SIGNER | P.F_WRITABLE) & 0xff) return false;
      if ((fl & P.F_SIGNER) && key !== wallet) return false;
    }
    if (o + 2 > d.length) return false;
    o += 2 + (d[o] | (d[o + 1] << 8));
  }
  return true;
}

export function verifySolanaInstruction(data, accountKeys, { pubSeed, root, aid, epoch }, network = "mainnet") {
  try {
    const program = pubkey(NETWORKS[network].program);
    const keys = accountKeys.map((k) => (typeof k === "string" ? b58encode(pubkey(k)) : b58encode(exact(k, 32))));
    if (!Number.isInteger(epoch) || epoch < 0 || epoch > 0xffffffff) return null;
    const cur = { pubSeed: exact(pubSeed, W.N), root: exact(root, W.N), aid: exact(aid, 32), epoch };
    const d = bytes(data);
    if (keys.length > 64 || !solanaShapeOk(d, keys, program, cur.aid)) return null;
    return signedLeaf(d, keys, program, cur);
  } catch { return null; }
}

export function verifyWots({ pubSeed, root, leaf, digest, signature, path }) {
  try {
    if (!Number.isInteger(leaf) || leaf < 0 || leaf >= W.LEAVES) return false;
    return W.verify(exact(pubSeed, W.N), exact(root, W.N), leaf, exact(digest, W.N), exact(signature, W.SIG_LEN), exact(path, W.PATH_LEN)) === true;
  } catch { return false; }
}

const word = (b, o) => { let v = 0n; for (let i = 0; i < 32; i++) v = (v << 8n) | BigInt(b[o + i]); return v; };
const small = (b, o, max) => { const v = word(b, o); if (v > BigInt(max)) throw new Error("value out of range"); return Number(v); };

export function decodeEvmExecute(calldata) {
  const d = bytes(calldata);
  if (d.length < 4 + 192 || !eq(d.subarray(0, 4), E.EXECUTE_SELECTOR)) throw new Error("not an OPEQ execute call");
  const b = d.subarray(4);
  const callsAt = small(b, 0, b.length), leaf = small(b, 32, E.EXEC_LIMIT - 1), deadline = word(b, 64);
  if (deadline >= 1n << 64n) throw new Error("the deadline does not fit in a uint64");
  const salt = small(b, 96, 0xffffffff), rnd = b.slice(128, 128 + E.N), proofAt = small(b, 160, b.length);
  const n = small(b, callsAt, 256), calls = [];
  let next = 32 * n;
  for (let i = 0; i < n; i++) {
    const rel = small(b, callsAt + 32 + i * 32, b.length);
    if (rel !== next) throw new Error("calldata is not in the exact form the OPEQ account accepts");
    const at = callsAt + 32 + rel;
    if (small(b, at + 64, b.length) !== 96) throw new Error("calldata is not in the exact form the OPEQ account accepts");
    const to = "0x" + bytesToHex(b.slice(at + 12, at + 32)).replace(/^0x/, "");
    const value = word(b, at + 32);
    const dAt = at + small(b, at + 64, b.length);
    const len = small(b, dAt, b.length);
    if (dAt + 32 + len > b.length) throw new Error("call data runs past the end");
    next += 128 + Math.ceil(len / 32) * 32;
    calls.push({ to, value, data: b.slice(dAt + 32, dAt + 32 + len) });
  }
  const plen = small(b, proofAt, b.length);
  if (plen !== E.PROOF_LEN || proofAt + 32 + plen > b.length) throw new Error("bad proof length");
  const proof = b.slice(proofAt + 32, proofAt + 32 + plen);
  if (!eq(E.encodeExecute(calls, leaf, deadline, salt, rnd, proof), d)) throw new Error("calldata is not in the exact form the OPEQ account accepts");
  return { leaf, deadline, salt, rnd, calls, proof };
}

export function verifyEvmExecute(calldata, { chainId, account, epoch, pubSeed, root }) {
  try {
    if (!Number.isSafeInteger(chainId) || chainId < 1 || !Number.isSafeInteger(epoch) || epoch < 0) return null;
    const ps = exact(pubSeed, E.N), rt = exact(root, E.N), acct = checkAddress(account);
    const x = decodeEvmExecute(calldata);
    const digest = E.execHasher(x.rnd, chainId, acct, epoch, x.leaf, x.deadline, x.calls)(x.salt);
    return eq(E.rootFromProof(ps, x.leaf, digest, x.proof), rt) ? { leaf: x.leaf, calls: x.calls, deadline: x.deadline } : null;
  } catch { return null; }
}

export function evmAccountAddress(words) {
  const m = M.fromWords(text(words));
  try {
    const id = E.deriveIdentityTree(m);
    return E.accountAddress(id.pubSeed, id.root);
  } finally { m.fill(0); }
}

export { MemoryStore, IdbStore, localCompute, parseUnits, formatUnits, checkAddress, b58encode, b58decode, hex, unhex, hexToBytes, bytesToHex };
export { BitcoinWallet, verifySeal, verifyKit, tripwireAddresses, cpuSolver, webgpuSolver } from "./bitcoin.js";
export const lowLevel = Object.freeze({ wots: W, evmWots: E, protocol: P, mnemonic: M });
