import { BitcoinWallet, Account, verifySeal, verifyKit, tripwireAddresses, MemoryStore, newWords, VERSION } from "../index.js";
import * as B from "../src/lib/bitcoin.js";
import * as O from "../src/lib/ots.js";
import * as S from "../src/lib/seal.js";
import * as M from "../src/lib/mnemonic.js";
import { sha256 } from "../src/lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const throws = async (f, re, m) => { try { await f(); ok(false, m); } catch (e) { ok(!re || re.test(e.message), `${m} (${e.message})`); } };

const words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
const leb = (v) => { const o = []; do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 0x80; o.push(b); } while (v); return Uint8Array.from(o); };
const resp = (b, status = 200) => ({ ok: status === 200, status, headers: { get: () => null }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) });
const alice = new TextEncoder().encode("https://alice.btc.calendar.opentimestamps.org");
const roots = new Map();
let nextHeight = 950000;
const heightOf = new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  const u = String(url);
  if (u.endsWith("/digest")) {
    const d = new Uint8Array(o.body);
    const op = { op: "prepend", arg: B.unhex("bb") };
    return resp(O.serialize({ msg: d, atts: [], ops: [{ ...op, next: { msg: O.apply(op, d), atts: [{ kind: O.PENDING, payload: Uint8Array.from([alice.length, ...alice]) }], ops: [] } }] }));
  }
  const m = u.match(/\/timestamp\/([0-9a-f]+)$/);
  if (m) {
    const at = B.unhex(m[1]);
    if (!heightOf.has(m[1])) { heightOf.set(m[1], nextHeight); roots.set(nextHeight, B.hex(sha256(at).reverse())); nextHeight++; }
    return resp(O.serialize({ msg: at, atts: [], ops: [{ op: "sha256", next: { msg: sha256(at), atts: [{ kind: O.BITCOIN, payload: leb(heightOf.get(m[1])) }], ops: [] } }] }));
  }
  throw new Error(`unexpected request ${u}`);
};
const blockRoot = async (h) => { if (!roots.has(h)) throw new Error("no such block"); return { root: roots.get(h), time: 1700000000, hash: "ab".repeat(32) }; };

function fundingTx(address, value, net) {
  const script = B.outputScript(address, net);
  const raw = B.concat(B.u32(2), B.varint(1), crypto.getRandomValues(new Uint8Array(32)), B.u32(0), B.varint(0), B.u32(0xffffffff), B.varint(1), B.u64(value), B.varint(script.length), script, B.u32(0));
  return { hex: B.hex(raw), txid: B.hex(B.dsha(raw).reverse()) };
}

function fakeApi() {
  const state = { funded: new Map(), coins: new Map(), txs: new Map(), spent: new Set(), sent: [] };
  return {
    state, pace: 0,
    fund(address, value, net = "signet") { const t = fundingTx(address, value, net); state.txs.set(t.txid, t.hex); state.funded.set(address, (state.funded.get(address) || 0) + 1); state.coins.set(address, [...(state.coins.get(address) || []), { txid: t.txid, vout: 0, value, confirmed: true }]); return t.txid; },
    async address(a) { return { funded: state.funded.get(a) || 0, spent: state.spent.has(a) ? 1 : 0, balance: 0n, complete: true }; },
    async coins(a) { return { coins: (state.coins.get(a) || []).map((c) => ({ ...c })), agreed: true, complete: true }; },
    async utxos(a) { return (await this.coins(a)).coins; },
    async txHex(txid) { if (!state.txs.has(txid)) throw new Error("unknown tx"); return state.txs.get(txid); },
    async feeRate() { return 2; },
    async broadcast(hex) { state.sent.push(hex); return B.readTx(B.unhex(hex)).txid; },
    async status() { return { known: true, confirmed: false }; },
    async outspent() { return false; },
  };
}

console.log("SDK", VERSION);
console.log("opening");
const store = new MemoryStore();
const w = await BitcoinWallet.open(words, { network: "signet", store });
const m = M.fromWords(words);
const ref = await B.BtcWallet.fromMaster(m, "signet", { address: async () => ({}) });
ok(w.id === (await BitcoinWallet.open(words.split(" "), { network: "signet", store: new MemoryStore() })).id, "the wallet id is stable for the same words");
ok(!JSON.stringify(w).includes("abandon") && !JSON.stringify(w).includes("branches"), "the wallet serializes without words or keys");
await throws(() => BitcoinWallet.open(words, { network: "regtest", store }), /network/, "an unknown network is refused");
await throws(() => BitcoinWallet.open(words, { network: "signet" }), /store/, "a store is required");
await throws(() => BitcoinWallet.open(words, { network: "signet", store, servers: ["https://a.example/api"] }), /two to four/, "a single server is refused");
await throws(() => BitcoinWallet.open(words, { network: "signet", store, servers: ["https://a.example/api", "https://a.example/other"] }), /different providers/, "two servers on the same host are refused");
await throws(() => BitcoinWallet.open(words, { network: "signet", store, servers: ["http://a.example/api", "https://b.example/api"] }), /https/, "plain http is refused");
await throws(() => BitcoinWallet.open(words, { network: "signet", store, servers: ["https://u:p@a.example/api", "https://b.example/api"] }), /credentials/, "credentials in a server URL are refused");
await throws(() => BitcoinWallet.open("abandon abandon", { network: "signet", store }), null, "bad words are refused");

const api = fakeApi();
w.w.api = api;
w.chain = { blockRoot };
const r0 = (await ref.key(0, 0)).address, r1 = (await ref.key(0, 1)).address;
api.fund(r0, 50000n);
let s = await w.scan();
ok(s.balance === 50000n && s.receiveAddress === r1, "a scan finds the funded address and hands out the next one");
ok(s.addresses.length === 1 && s.addresses[0].address === r0 && !s.addresses[0].exposed, "the funded address is listed and not exposed");

console.log("sending");
const dest = (await (await B.BtcWallet.fromMaster(crypto.getRandomValues(new Uint8Array(32)), "signet", { address: async () => ({}) })).key(0, 0)).address;
await throws(() => w.send(dest, 1000n, { private: true }), /mainnet only/, "private sending on signet is refused");
await throws(() => w.preview(dest, 0n), /out of range/, "a zero amount is refused");
await throws(() => w.preview(dest, 1.5), /whole number/, "a fractional amount is refused");
await throws(() => w.preview(dest, "21000000000000001"), /out of range|whole number/, "more than 21 million BTC is refused");
await throws(() => w.preview(r1, 1000n), /own addresses/, "sending to the wallet's own address is refused");
await throws(() => w.preview(dest, 1000n, { feeRate: 501 }), /feeRate/, "a fee rate above the cap is refused");
await throws(() => w.preview(dest, 1000n, { feeRate: 20 }), /more than 5%/, "a fee above 5% of the amount is refused by default");
const pv = await w.preview(dest, 10000n);
ok(pv.send === 10000n && pv.fee > 0n && pv.from[0] === r0 && pv.change && !("inputs" in pv && typeof pv.inputs !== "number"), "a preview shows amount, fee and source without keys");
ok(!JSON.stringify(pv, (k, v) => (typeof v === "bigint" ? v.toString() : v)).includes("key"), "a preview carries no key material");
const sent = await w.send(dest, 10000n, { private: false });
ok(/^[0-9a-f]{64}$/.test(sent.txid) && api.state.sent.length === 1 && sent.private === false, "a public send broadcasts once");
const tx = B.readTx(B.unhex(api.state.sent[0]));
ok(tx.outs.length === 2 && tx.outs[0].value === 10000n && tx.outs.reduce((n, o) => n + o.value, 0n) + sent.fee === 50000n, "the address is emptied: amount + change + fee = everything on it");
const rec = await store.get(`btc:signet:${w.id}`);
ok(rec && rec.pending.length === 1 && rec.pending[0].txid === sent.txid && rec.revealed.includes(r0), "the spend and the revealed address are saved in the store");
const w2 = await BitcoinWallet.open(words, { network: "signet", store });
w2.w.api = api;
s = await w2.scan();
ok(w2.w.pending.length === 1 && s.balance === 0n, "a second instance on the same store sees the pending spend and does not count its coin");
await throws(() => w2.preview(dest, 1000n), /no confirmed bitcoin|not enough/, "a coin in a pending spend is not spent twice");
api.state.spent.add(r0);
api.state.coins.set(r0, []);
s = await w2.scan();
ok(w2.w.pending.length === 0 && s.receiveAddress !== r0, "once the spend lands the pending entry is cleared");

console.log("exposed coins");
api.fund(r0, 30000n);
s = await w2.scan();
ok(s.exposed.length === 1 && s.exposed[0].address === r0, "coins sent to an address that already spent are flagged");
const mv = await w2.moveExposed({ private: false });
ok(mv.from.length === 1 && mv.from[0] === r0 && mv.change && mv.change !== r0, "moving exposed coins sends them to a fresh change address");

console.log("seals");
const w3 = await BitcoinWallet.open(words, { network: "signet", store: new MemoryStore() });
const api3 = fakeApi();
w3.w.api = api3;
w3.chain = { blockRoot };
api3.fund(r0, 40000n);
const sr = await w3.seal();
ok(sr.sealed.includes(r0) && sr.sealed.includes(r1) && !sr.error, "the funded address and the receive address are sealed");
ok(w3.seals().every((x) => x.bitcoinBlock === null), "fresh seals wait for a block");
for (const [a, r] of Object.entries(w3.book.r.seals)) w3.book.r.seals[a] = { ...r, at: r.at - 7200000 };
const sr2 = await w3.seal();
ok(sr2.confirmed.length === 2 && w3.seals().every((x) => x.bitcoinBlock >= 950000), "after an hour the seals are confirmed against the block");
const { kit, skipped } = await w3.recoveryKit();
ok(kit.seals.length === 2 && !skipped.length && kit.seals.every((e) => e.bip322_full_signature === null), "the kit leaves the signatures out by default");
const vk = await verifyKit(kit, { blockRoot });
ok(vk.valid && vk.seals.every((x) => x.signature === "not included" && x.block.height >= 950000), "a kit without signatures verifies its timestamps");
const full = (await w3.recoveryKit({ includeSignatures: true })).kit;
const vf = await verifyKit(full, { blockRoot });
ok(vf.valid && vf.seals.every((x) => x.signature === "verified"), "a kit with signatures verifies the BIP-322 proof and the commitment");

console.log("verifier");
const e0 = full.seals[0];
const tamper = async (f, re, m) => { const e = structuredClone(e0); f(e); const v = await verifySeal(e, { network: "signet", blockRoot }); ok(!v.valid && (!re || v.problems.some((p) => re.test(p))), `${m} (${v.problems[0]})`); };
const flip = (b64, at) => { const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); b[at < 0 ? b.length + at : at] ^= 1; let s2 = ""; for (const x of b) s2 += String.fromCharCode(x); return btoa(s2); };
await tamper((e) => { e.bip322_full_signature = flip(e.bip322_full_signature, 70); }, null, "a changed signature byte is refused");
await tamper((e) => { e.salt = "00".repeat(32); }, /message/, "another salt is refused");
await tamper((e) => { e.message = e.message.replace("bitcoin-signet", "bitcoin-mainnet"); }, /message/, "a message for another network is refused");
await tamper((e) => { e.address = full.seals[1].address; }, /scriptPubKey/, "another address is refused");
await tamper((e) => { e.commitment = full.seals[1].commitment; }, null, "another commitment is refused");
await tamper((e) => { e.opentimestamps_file = full.seals[1].opentimestamps_file; }, /different commitment/, "another seal's timestamp file is refused");
await tamper((e) => { e.bitcoin_block = 1; }, /kit says/, "a kit that misstates the block is flagged");
await tamper((e) => { e.bip322_full_signature = full.seals[1].bip322_full_signature; }, null, "another address's signature is refused");
const highS = (() => {
  const b = Uint8Array.from(atob(e0.bip322_full_signature), (c) => c.charCodeAt(0));
  const p = 4 + 2 + 1 + 36 + 1 + 4 + 1 + 8 + 1 + 1 + 1;
  const sl = b[p], sig = b.slice(p + 1, p + 1 + sl);
  const rl = sig[3], sl2 = sig[5 + rl];
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const sv = N - BigInt("0x" + B.hex(sig.slice(6 + rl, 6 + rl + sl2)));
  let sh = sv.toString(16); if (sh.length % 2) sh = "0" + sh; let sb = B.unhex(sh); if (sb[0] & 0x80) sb = B.concat(Uint8Array.of(0), sb);
  const r = sig.slice(4, 4 + rl);
  const der = B.concat(Uint8Array.of(0x30, 4 + rl + sb.length, 0x02, rl), r, Uint8Array.of(0x02, sb.length), sb, Uint8Array.of(1));
  const out = B.concat(b.slice(0, p), Uint8Array.of(der.length), der, b.slice(p + 1 + sl));
  let s2 = ""; for (const x of out) s2 += String.fromCharCode(x); return btoa(s2);
})();
await tamper((e) => { e.bip322_full_signature = highS; }, /high S/, "the same signature with high S is refused");
const liar = await verifySeal(e0, { network: "signet", blockRoot: async () => ({ root: "11".repeat(32), time: 1, hash: "ab".repeat(32) }) });
ok(!liar.valid && liar.block === null, "a block that does not match the timestamp is not accepted");
const wrongNet = await verifySeal(e0, { network: "main", blockRoot });
ok(!wrongNet.valid, "a signet seal does not verify as mainnet");
await throws(() => verifyKit({ format: "x", seals: [] }), /not an OPEQ/, "a foreign file is not read as a kit");
ok(!(await verifyKit({ ...full, seals: [] }, { blockRoot })).valid, "an empty kit is not valid");

console.log("tripwire");
const tw = tripwireAddresses("main");
ok(tw.canaries.length === 3 && tw.canaries[0].address === "bc1qzzq5nqfej245rq7zu6gekdzq7n74hzmy6t5pfu" && tw.satoshiCoins.length === 11, "the tripwire lists the three canaries and Satoshi's coins");
const tr = await w.tripwire();
ok(tr.level === "none" && tr.errors === 0, "a tripwire check with nothing moved stays quiet");

console.log("from an OPEQ account");
const vstore = new MemoryStore();
const acct = new Account({ store: vstore }, { payer: null }, { id: "acct", master: M.fromWords(words) });
const ab = await acct.bitcoin({ network: "signet" });
ok(ab.id === w3.id && (await ab.w.key(0, 0)).address === r0, "account.bitcoin() opens the same Bitcoin wallet as the words");
acct.close();
ok(ab.w.branches === null, "closing the account closes its Bitcoin wallet");

console.log("closing");
w.close();
await throws(() => w.scan(), /closed/, "a closed wallet refuses to work");
ok(w.w.branches === null, "closing wipes the keys");

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
