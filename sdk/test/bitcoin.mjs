import { BitcoinWallet, Account, verifySeal, verifyKit, tripwireAddresses, MemoryStore, VERSION } from "../index.js";
import * as B from "../src/lib/bitcoin.js";
import * as O from "../src/lib/ots.js";
import * as S from "../src/lib/seal.js";
import * as M from "../src/lib/mnemonic.js";
import { sha256 } from "../src/lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const throws = async (f, re, m) => { try { await f(); ok(false, m); } catch (e) { ok(!re || re.test(e.message), `${m} (${e.message})`); } };
const J = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x));

const words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
const leb = (v) => { const o = []; do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 0x80; o.push(b); } while (v); return Uint8Array.from(o); };
const resp = (b, status = 200) => ({ ok: status === 200, status, headers: { get: () => null }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length), text: async () => new TextDecoder().decode(b), json: async () => JSON.parse(new TextDecoder().decode(b)) });
const jresp = (o, status = 200) => resp(new TextEncoder().encode(JSON.stringify(o)), status);
const alice = new TextEncoder().encode("https://alice.btc.calendar.opentimestamps.org");
const roots = new Map();
let nextHeight = 950000, calendarLies = false, slip = null;
const heightOf = new Map(), seen = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  seen.push(u);
  if (u.endsWith("/digest")) {
    const d = new Uint8Array(o.body);
    const op = { op: "prepend", arg: B.unhex("bb") };
    return resp(O.serialize({ msg: d, atts: [], ops: [{ ...op, next: { msg: O.apply(op, d), atts: [{ kind: O.PENDING, payload: Uint8Array.from([alice.length, ...alice]) }], ops: [] } }] }));
  }
  const m = u.match(/\/timestamp\/([0-9a-f]+)$/);
  if (m) {
    const at = B.unhex(m[1]);
    if (calendarLies) return resp(O.serialize({ msg: at, atts: [], ops: [{ op: "sha256", next: { msg: sha256(at), atts: [{ kind: O.BITCOIN, payload: leb(900001) }], ops: [] } }] }));
    if (!heightOf.has(m[1])) { heightOf.set(m[1], nextHeight); roots.set(nextHeight, B.hex(sha256(at).reverse())); nextHeight++; }
    return resp(O.serialize({ msg: at, atts: [], ops: [{ op: "sha256", next: { msg: sha256(at), atts: [{ kind: O.BITCOIN, payload: leb(heightOf.get(m[1])) }], ops: [] } }] }));
  }
  if (u.startsWith("https://slipstream.mara.com/") && slip) return slip(u, o);
  throw new Error(`unexpected request ${u}`);
};
const blockRoot = async (h) => { if (!roots.has(h)) throw new Error("no such block"); return { root: roots.get(h), time: 1700000000, hash: "ab".repeat(32) }; };

function fundingTx(address, value, net) {
  const script = B.outputScript(address, net);
  const raw = B.concat(B.u32(2), B.varint(1), crypto.getRandomValues(new Uint8Array(32)), B.u32(0), B.varint(0), B.u32(0xffffffff), B.varint(1), B.u64(value), B.varint(script.length), script, B.u32(0));
  return { hex: B.hex(raw), txid: B.hex(B.dsha(raw).reverse()) };
}

function fakeApi(net = "signet") {
  const state = { funded: new Map(), coins: new Map(), txs: new Map(), spent: new Set(), sent: [], moved: false, down: false, fee: 2, onBroadcast: null, status: null };
  return {
    state, pace: 0,
    fund(address, value, confirmed = true) { const t = fundingTx(address, value, net); state.txs.set(t.txid, t.hex); state.funded.set(address, (state.funded.get(address) || 0) + 1); state.coins.set(address, [...(state.coins.get(address) || []), { txid: t.txid, vout: 0, value, confirmed }]); return t.txid; },
    async address(a) { if (state.down) throw new Error("down"); return { funded: state.funded.get(a) || 0, spent: state.spent.has(a) ? 1 : 0, balance: 0n, complete: true }; },
    async coins(a) { return { coins: (state.coins.get(a) || []).map((c) => ({ ...c })), agreed: true, complete: true }; },
    async utxos(a) { return (await this.coins(a)).coins; },
    async txHex(txid) { if (!state.txs.has(txid)) throw new Error("unknown tx"); return state.txs.get(txid); },
    async feeRate() { return state.fee; },
    async broadcast(hex) { if (state.onBroadcast) await state.onBroadcast(hex); state.sent.push(hex); return B.readTx(B.unhex(hex)).txid; },
    async status() { return state.status || { known: false, definite: true }; },
    async outspent(txid, vout, strict) { if (state.down) throw new Error("down"); return state.moved && !strict; },
  };
}
const newDest = async (net = "signet") => (await (await B.BtcWallet.fromMaster(crypto.getRandomValues(new Uint8Array(32)), net, { address: async () => ({}) })).key(0, 0)).address;
const m = M.fromWords(words);
const idOf = (net) => `btc:${net}:${B.hex(sha256(new TextEncoder().encode("opeq/bitcoin/wallet-id/v1"), m)).slice(0, 32)}`;

console.log("SDK", VERSION);
console.log("opening");
const ref = await B.BtcWallet.fromMaster(m, "signet", { address: async () => ({}) });
const refMain = await B.BtcWallet.fromMaster(m, "main", { address: async () => ({}) });
const r0 = (await ref.key(0, 0)).address, r1 = (await ref.key(0, 1)).address;
const store = new MemoryStore();
const api = fakeApi();
const w = await BitcoinWallet.open(words, { network: "signet", store, api, blockRoot });
ok(J(w) === '{"network":"signet"}' && Object.keys(w).join() === "network", "the wallet serializes as its network only, no words, keys or id");
await throws(() => BitcoinWallet.open(words, { network: "signet", store, api }), /already open/, "a second wallet object on the same store is refused");
await throws(() => BitcoinWallet.open(words, { network: "regtest", store: new MemoryStore() }), /network/, "an unknown network is refused");
await throws(() => BitcoinWallet.open(words, { network: "constructor", store: new MemoryStore() }), /network must be/, "a network named after an object property is refused cleanly");
await throws(() => BitcoinWallet.open(words, { network: "signet" }), /store/, "a store is required");
const sv = (list) => BitcoinWallet.open(words, { network: "signet", store: new MemoryStore(), servers: list });
await throws(() => sv(["https://a.example/api"]), /two to four/, "a single server is refused");
await throws(() => sv(["https://a.example/api", "https://a.example/other"]), /different providers/, "two servers on the same host are refused");
await throws(() => sv(["https://mempool.space/api", "https://mempool.space./api"]), /different providers/, "a trailing dot does not make a second provider");
await throws(() => sv(["https://mempool.space/api", "https://www.mempool.space/api"]), /different providers/, "a subdomain does not make a second provider");
await throws(() => sv(["http://localhost:3000/api", "http://127.0.0.1:3000/api"]), /different providers/, "localhost and 127.0.0.1 on one port are one server");
await throws(() => sv(["https://169.254.169.254/api", "https://b.example/api"]), /IP address/, "IP address servers are refused");
await throws(() => sv(["http://a.example/api", "https://b.example/api"]), /https/, "plain http is refused");
for (const bad of ["https://u:p@a.example/api", "https://@a.example/api", "https://a.example/api?", "https://a.example/api#"]) await throws(() => sv([bad, "https://b.example/api"]), /credentials, a query/, `a server URL like ${bad} is refused`);
await throws(() => BitcoinWallet.open("abandon abandon", { network: "signet", store: new MemoryStore() }), null, "bad words are refused");

api.fund(r0, 50000n);
let s = await w.scan();
ok(s.balance === 50000n && s.receiveAddress === r1, "a scan finds the funded address and hands out the next one");

console.log("sending");
const dest = await newDest();
await throws(() => w.send(dest, 1000n, { private: true }), /mainnet only/, "private sending on signet is refused before anything is built");
await throws(() => w.send(dest, 1000n, { private: "false" }), /true or false/, "a private flag that is not a boolean is refused");
await throws(() => w.preview(dest, 0n), /out of range/, "a zero amount is refused");
await throws(() => w.preview(dest, 1.5), /whole number/, "a fractional amount is refused");
await throws(() => w.preview(r1, 1000n), /own addresses/, "sending to the wallet's own address is refused");
await throws(() => w.preview(dest, 1000n, { feeRate: 501 }), /feeRate/, "a fee rate above the cap is refused");
await throws(() => w.preview(dest, 1000n, { feeRate: 20 }), /more than 5%/, "a fee above 5% of the amount is refused by default");
await throws(() => w.preview(dest, 5000n, { sweep: true }), /no amount/, "an amount together with sweep is refused");
await throws(() => w.preview(dest, null, { sweep: "no" }), /true or false/, "a sweep flag that is not a boolean is refused");
const pv = await w.preview(dest, 10000n);
ok(pv.send === 10000n && pv.fee > 0n && pv.from[0] === r0 && pv.change && !J(pv).includes("key"), "a preview shows amount, fee and source without key material");
ok(typeof w.build === "undefined" && typeof w.push === "undefined", "the internal plan and sign steps are not reachable from outside");
let storedAtBroadcast = null;
api.state.onBroadcast = async () => { storedAtBroadcast = await store.get(idOf("signet")); };
const sent = await w.send(dest, 10000n, { private: false });
ok(storedAtBroadcast && storedAtBroadcast.pending.some((p) => p.txid === sent.txid) && storedAtBroadcast.revealed.includes(r0), "the spend is saved in the store before the transaction leaves");
const tx = B.readTx(B.unhex(api.state.sent[0]));
ok(tx.outs.length === 2 && tx.outs[0].value === 10000n && tx.outs.reduce((n, o) => n + o.value, 0n) + sent.fee === 50000n, "the address is emptied and the reported fee is the real one");
s = await w.scan();
ok(s.pending.length === 1 && s.balance === 0n, "the pending spend holds its coin");
await throws(() => w.preview(dest, 1000n), /no confirmed bitcoin|not enough/, "a coin in a pending spend is not spent twice");
api.state.spent.add(r0);
api.state.coins.set(r0, []);
s = await w.scan();
ok(s.pending.length === 0 && s.receiveAddress !== r0, "once the spend lands the pending entry is cleared");

console.log("exposed coins");
api.fund(r0, 30000n);
s = await w.scan();
ok(s.exposed.length === 1 && s.exposed[0].address === r0, "coins sent to an address that already spent are flagged");
api.state.fee = 30;
await throws(() => w.moveExposed({ private: false }), /more than 5%/, "moving exposed coins at a fee above 5% is refused");
api.state.fee = 2;
const mv = await w.moveExposed({ private: false });
ok(mv.from.length === 1 && mv.from[0] === r0 && mv.change && mv.change !== r0, "moving exposed coins sends them to a fresh change address");
const mvHex = api.state.sent.at(-1), mvId = B.readTx(B.unhex(mvHex)).txid;
api.state.coins.set(r0, []);
api.state.txs.set(mvId, mvHex);
api.state.coins.set(mv.change, [{ txid: mvId, vout: 0, value: mv.send, confirmed: true }]);
api.state.funded.set(mv.change, 1);
await w.scan();
api.fund(mv.change, 7000n, false);
await throws(() => w.send(dest, 10000n, { private: false }), /does not take/, "a spend that would leave unconfirmed coins behind a revealed key is refused");

console.log("private sending on mainnet");
const mstore = new MemoryStore();
const mapi = fakeApi("main");
const mw = await BitcoinWallet.open(words, { network: "main", store: mstore, api: mapi, blockRoot });
mapi.fund((await refMain.key(0, 0)).address, 80000n);
await mw.scan();
const mdest = await newDest("main");
slip = async () => jresp({ status: "error", message: "fee rate below minimum" }, 400);
await throws(() => mw.send(mdest, 20000n), /refused/, "a refused private send is reported");
ok(mapi.state.sent.length === 0, "a refused private send never falls back to public");
s = await mw.scan();
ok(s.pending.length === 0 && s.balance === 80000n, "the coins of a refused private send are released");
slip = async () => { throw new Error("offline"); };
let txErr = null;
try { await mw.send(mdest, 20000n); } catch (e) { txErr = e; }
ok(txErr && /^[0-9a-f]{64}$/.test(txErr.txid) && /may still arrive/.test(txErr.message), "a private send that may have arrived reports its txid");
s = await mw.scan();
ok(s.pending.length === 1 && s.pending[0].private && s.balance === 0n, "its coins stay reserved");
const statusSeen = seen.length;
slip = async () => { throw new Error("offline"); };
mapi.state.status = { known: false, definite: true };
const st = await mw.status(txErr.txid);
ok(seen.slice(statusSeen).some((u) => u.includes("slipstream")) && !st.known && !st.definite, "status of a private spend asks the miner and is never 'definitely unknown' from public servers alone");
slip = async () => jresp({ is_success: false }, 400);
let cp = await mw.checkPending();
ok(cp.length === 1 && !cp[0].released, "checkPending does not release a fresh private spend");
const rec = await mstore.get(idOf("main"));
rec.pending[0].at -= 4 * 86400000;
await mstore.put(rec);
cp = await mw.checkPending();
ok(cp.length === 1 && cp[0].released, "after three days, unknown to the network and the miner, its coins are released");

console.log("tripwire");
const tw = tripwireAddresses("main");
ok(tw.canaries.length === 3 && tw.canaries[0].address === "bc1qzzq5nqfej245rq7zu6gekdzq7n74hzmy6t5pfu" && tw.satoshiCoins.length === 11, "the tripwire lists the three canaries and Satoshi's coins");
let tr = await mw.tripwire();
ok(tr.level === "none" && tr.errors === 0, "a tripwire check with nothing moved stays quiet");
mapi.state.down = true;
tr = await mw.tripwire();
ok(tr.level === "unknown", "a tripwire check that reached no server says unknown, not none");
mapi.state.down = false; mapi.state.moved = true;
tr = await mw.tripwire();
ok(tr.level === "watch" && tr.confirmed === false, "a move only one server reports is a watch, not an alarm");

console.log("seals");
const sstore = new MemoryStore();
const api3 = fakeApi();
const w3 = await BitcoinWallet.open(words, { network: "signet", store: sstore, api: api3, blockRoot });
api3.fund(r0, 40000n);
const sr = await w3.seal();
ok(sr.sealed.includes(r0) && sr.sealed.includes(r1) && !sr.error, "the funded address and the receive address are sealed");
ok(w3.seals().every((x) => x.bitcoinBlock === null), "fresh seals wait for a block");
const age = async (ms) => { const r = await sstore.get(idOf("signet")); for (const a of Object.keys(r.seals)) r.seals[a] = { ...r.seals[a], at: r.seals[a].at - ms, tried: r.seals[a].tried - ms }; await sstore.put(r); };
await age(7200000);
calendarLies = true;
let sr2 = await w3.seal();
ok(sr2.confirmed.length === 0 && w3.seals().every((x) => x.bitcoinBlock === null), "a calendar anchor that no block confirms is not accepted");
let r3 = await sstore.get(idOf("signet"));
ok(Object.values(r3.seals).every((x) => O.pending(S.treeOf(x)) === 1), "the seal keeps its pending calendar after a bad answer");
calendarLies = false;
await age(7200000);
sr2 = await w3.seal();
ok(sr2.confirmed.length === 2 && w3.seals().every((x) => x.bitcoinBlock >= 950000), "with an honest answer the seals are confirmed against the block");
const pendingRec = Object.values((await sstore.get(idOf("signet"))).seals)[0];
const cleaned = S.cleanSeals({ [r0]: { ...pendingRec, height: 123456789, at: Date.now() + 86400000 * 30 } });
ok(cleaned[r0].height === null && cleaned[r0].at <= Date.now(), "a stored block height the timestamp does not prove is dropped, and a future time is clamped");
const { kit, skipped } = await w3.recoveryKit();
ok(kit.seals.length === 2 && !skipped.length && kit.seals.every((e) => e.bip322_full_signature === null), "the kit leaves the signatures out by default");
const vk = await verifyKit(kit, { blockRoot });
ok(!vk.valid && !vk.timestamped && vk.commitmentsTimestamped && vk.seals.every((x) => x.commitmentTimestamped && !x.timestamped && x.ownership === "not proven"), "a kit without signatures shows its commitments timestamped but proves nothing about ownership");
const full = (await w3.recoveryKit({ includeSignatures: true })).kit;
const vf = await verifyKit(full, { blockRoot });
ok(vf.valid && vf.seals.every((x) => x.signature === "verified" && x.ownership === "proven"), "a kit with signatures verifies the BIP-322 proof and the commitment");
api3.state.funded.clear(); api3.state.coins.clear();
await w3.scan();
const later = await w3.recoveryKit({ includeSignatures: true });
ok(later.kit.seals.length === 2, "the kit includes every stored seal, even for addresses the latest scan does not list");

console.log("verifier");
const e0 = full.seals[0];
const tamper = async (f, re, m2) => { const e = structuredClone(e0); f(e); const v = await verifySeal(e, { network: "signet", blockRoot }); ok(!v.valid && (!re || v.problems.some((p) => re.test(p))), `${m2} (${v.problems[0]})`); };
const flip = (b64, at) => { const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); b[at] ^= 1; let s2 = ""; for (const x of b) s2 += String.fromCharCode(x); return btoa(s2); };
await tamper((e) => { e.bip322_full_signature = flip(e.bip322_full_signature, 70); }, /does not verify/, "a changed signature byte is refused");
await tamper((e) => { e.salt = "00".repeat(32); }, /message/, "another salt is refused");
await tamper((e) => { e.message = e.message.replace("bitcoin-signet", "bitcoin-mainnet"); }, /message/, "a message for another network is refused");
await tamper((e) => { e.address = full.seals[1].address; }, /scriptPubKey/, "another address is refused");
await tamper((e) => { e.commitment = full.seals[1].commitment; }, null, "another commitment is refused");
await tamper((e) => { e.opentimestamps_file = full.seals[1].opentimestamps_file; }, /different commitment/, "another seal's timestamp file is refused");
await tamper((e) => { e.bitcoin_block = 1; }, /kit says/, "a kit that misstates the block is flagged");
await tamper((e) => { e.bip322_full_signature = full.seals[1].bip322_full_signature; }, null, "another address's signature is refused");
const fakeRoot = "5a".repeat(32);
const zeroOp = { msg: B.unhex(fakeRoot).reverse(), atts: [{ kind: O.BITCOIN, payload: leb(900000) }], ops: [] };
const victim = "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
const vscript = B.concat(Uint8Array.of(0, 20), B.segwitDecode("bc", victim).program), vsalt = new Uint8Array(32).fill(7);
let s64 = ""; for (const x of O.file(zeroOp)) s64 += String.fromCharCode(x);
const forgery = { address: victim, scriptPubKey: B.hex(vscript), salt: B.hex(vsalt), message: S.pactMessage("main", vscript, vsalt), bip322_full_signature: null, commitment: B.hex(zeroOp.msg), opentimestamps_file: btoa(s64), bitcoin_block: 900000 };
const fv = await verifySeal(forgery, { network: "main", blockRoot: async () => ({ root: fakeRoot, time: 1, hash: "cd".repeat(32) }) });
ok(!fv.valid && !fv.timestamped && fv.ownership === "not proven", "a forged seal that anchors a block's own merkle root with no hash step is refused");
const liar = await verifySeal(e0, { network: "signet", blockRoot: async () => ({ root: "11".repeat(32), time: 1, hash: "ab".repeat(32) }) });
ok(!liar.valid && liar.block === null, "a block that does not match the timestamp is not accepted");
ok(!(await verifySeal(e0, { network: "main", blockRoot })).valid, "a signet seal does not verify as mainnet");
await throws(() => verifyKit({ format: "x", seals: [] }), /not an OPEQ/, "a foreign file is not read as a kit");
ok(!(await verifyKit({ ...full, seals: [] }, { blockRoot })).valid, "an empty kit is not valid");
const dup = await verifyKit({ ...full, seals: [e0, e0] }, { blockRoot });
ok(!dup.valid && dup.seals[1].problems[0].includes("twice"), "an address listed twice is refused");
await throws(() => verifyKit({ ...full, seals: Array(501).fill(e0) }, { blockRoot }), /more than 500/, "an oversized kit is refused");
let calls = 0;
const many = Array.from({ length: 70 }, (_, i) => { const c = B.unhex(e0.commitment); const t = { msg: c, atts: [], ops: [{ op: "sha256", next: { msg: sha256(c), atts: [{ kind: O.BITCOIN, payload: leb(910000 + i) }], ops: [] } }] }; let b = ""; for (const x of O.file(t)) b += String.fromCharCode(x); return { ...e0, address: i ? `x${i}` : e0.address, opentimestamps_file: btoa(b) }; });
await verifyKit({ ...full, seals: many }, { blockRoot: async () => { calls++; throw new Error("no"); } });
ok(calls <= 64, `a kit cannot make the verifier look up more than 64 blocks (${calls})`);
const t0 = Date.now();
for (let i = 0; i < 20; i++) await verifySeal(e0, { network: "signet", blockRoot });
const per = (Date.now() - t0) / 20;
ok(per < 15, `a signature check is fast (${per.toFixed(1)} ms)`);

const down = await verifyKit(full, { blockRoot: async () => { const e = new Error("the Bitcoin network service answered 503"); e.status = 503; throw e; } });
ok(!down.valid && down.seals[0].problems.some((p) => /could not be checked/.test(p)), "an unreachable coin server is reported as 'could not check', not as a bad seal");
let costly = false;
try { const c = B.unhex(e0.commitment); const big = new Uint8Array(4000).fill(1); const t = { msg: c, atts: [], ops: [] }; for (let i = 0; i < 400; i++) t.ops.push({ op: "append", arg: Uint8Array.of(i & 255, i >> 8), next: { msg: null, atts: [], ops: [{ op: "ripemd160", next: { msg: null, atts: [{ kind: O.PENDING, payload: Uint8Array.from([alice.length, ...alice]) }], ops: [] } }] } }); const pre = { msg: c, atts: [], ops: [{ op: "append", arg: big, next: t }] };
  const fix = (n) => { for (const o of n.ops) { o.next.msg = O.apply(o, n.msg); fix(o.next); } }; t.msg = O.apply(pre.ops[0], c); fix(t); O.parse(O.serialize(pre), c); } catch (e) { costly = /too costly/.test(e.message); }
ok(costly, "a timestamp built to burn CPU while parsing is refused");

console.log("block headers");
const hdr = new Uint8Array(80); hdr[0] = 1; hdr.set(sha256(new TextEncoder().encode("root")), 36); hdr[68] = 0x00; hdr[69] = 0xe1; hdr[70] = 0xf5; hdr[71] = 0x65;
const hh = B.hex(B.dsha(hdr).reverse());
const saved = globalThis.fetch;
const serve = (h) => async (u) => { u = String(u); if (u.includes("/block-height/")) return resp(new TextEncoder().encode(hh)); if (u.endsWith("/header")) return resp(new TextEncoder().encode(B.hex(h))); throw new Error(u); };
globalThis.fetch = serve(hdr);
const br = await new B.Network(["https://a.example/api", "https://b.example/api"]).blockRoot(950000);
ok(br.hash === hh && br.root === B.hex(sha256(new TextEncoder().encode("root")).reverse()) && br.time === 0x65f5e100, "block root and time come from a header checked against its hash");
const bad = hdr.slice(); bad[68] = 1;
globalThis.fetch = serve(bad);
await throws(() => new B.Network(["https://a.example/api", "https://b.example/api"]).blockRoot(950000), /does not match/, "a server that changes the block time is caught");
const late2038 = hdr.slice(); late2038[71] = 0x90;
globalThis.fetch = serve(late2038);
const lh = B.hex(B.dsha(late2038).reverse());
globalThis.fetch = async (u) => { u = String(u); if (u.includes("/block-height/")) return resp(new TextEncoder().encode(lh)); if (u.endsWith("/header")) return resp(new TextEncoder().encode(B.hex(late2038))); throw new Error(u); };
ok((await new B.Network(["https://a.example/api", "https://b.example/api"]).blockRoot(950000)).time === 0x90f5e100, "block times after 2038 read correctly");
const hugeTx = "02" + "00".repeat(1500000);
globalThis.fetch = async () => resp(new TextEncoder().encode(hugeTx));
ok((await new B.Esplora("https://a.example/api").txHex("ab".repeat(32))).length === hugeTx.length, "a coin from a large transaction can still be checked");
globalThis.fetch = async () => ({ ok: true, status: 200, headers: { get: () => "999999999" }, text: async () => { throw new Error("read"); } });
await throws(() => new B.Esplora("https://a.example/api").get("/x"), /too much/, "an oversized coin server answer is refused before it is read");
globalThis.fetch = saved;

console.log("from an OPEQ account");
const vstore = new MemoryStore();
const acct = new Account({ store: vstore }, { payer: null }, { id: "acct", master: M.fromWords(words) });
const [ab, ab2] = await Promise.all([acct.bitcoin({ network: "signet" }), acct.bitcoin({ network: "signet" })]);
ok(ab === ab2, "account.bitcoin() hands out one wallet object per network");
const late = acct.bitcoin({ network: "main" });
acct.close();
await throws(() => late, /closed/, "a Bitcoin wallet opened while the account closes is closed and refused");
await throws(() => ab.scan(), /closed/, "closing the account closes its Bitcoin wallet");
const acct2 = new Account({ store: new MemoryStore() }, { payer: null }, { id: "acct2", master: M.fromWords(words) });
await acct2.bitcoin({ network: "signet" });
await throws(() => acct2.bitcoin({ network: "signet", servers: ["https://a.example/api", "https://b.example/api"] }), /other servers/, "asking again with other servers is refused, not silently ignored");
acct2.close();
await throws(() => vstore.put({ id: "x", epoch: 1, next_leaf: 3 }).then(() => vstore.put({ id: "x" })), /no key counter/, "a record without a key counter cannot replace one that has it");

console.log("closing");
const cstore = new MemoryStore(), capi = fakeApi();
const cw = await BitcoinWallet.open(words, { network: "signet", store: cstore, api: capi, blockRoot });
capi.fund(r0, 60000n);
await cw.scan();
let gate; capi.coins = ((orig) => async (a) => { await new Promise((r) => { gate = r; }); return orig.call(capi, a); })(capi.coins);
const racing = cw.send(dest, 10000n, { private: false }).then(() => "sent", (e) => e.message);
await new Promise((r) => setTimeout(r, 20));
cw.close();
await throws(() => BitcoinWallet.open(words, { network: "signet", store: cstore, api: capi }), /already open/, "a closing wallet stays registered until its running call ends");
gate();
const outcome = await racing;
ok(/closed/.test(outcome) && capi.state.sent.length === 0, `a send still running when the wallet closes signs nothing (${outcome})`);
await new Promise((r) => setTimeout(r, 10));
const reopened = await BitcoinWallet.open(words, { network: "signet", store: cstore, api: fakeApi(), blockRoot });
ok(!!reopened, "after the running call ends the wallet can be opened again");
reopened.close();
w.close();
await throws(() => w.scan(), /closed/, "a closed wallet refuses to work");
await new Promise((r) => setTimeout(r, 10));
const again = await BitcoinWallet.open(words, { network: "signet", store, api, blockRoot });
ok(!!again, "after closing, the wallet opens again on the same store");
again.close(); mw.close(); w3.close();

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
