import { createHash, pbkdf2Sync } from "node:crypto";
import * as B from "../lib/bitcoin.js";
import { toWords } from "../lib/mnemonic.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const throws = (f, re, m) => { try { f(); ok(false, m + " (did not throw)"); } catch (e) { ok(re.test(e.message), `${m}: ${e.message}`); } };
const enc = new TextEncoder();

console.log("hashes");
for (const [msg, want] of [["", "9c1185a5c5e9fc54612808977ee8f548b2258d31"], ["abc", "8eb208f7e05d987a9b044a8e98c6b087f15a0bfc"], ["message digest", "5d0689ef49d2fae572b881b123a85ffa21595f36"], ["12345678901234567890123456789012345678901234567890123456789012345678901234567890", "9b752e45573d4b39f4dbd3323cab82bf63326bfb"]]) {
  ok(B.hex(B.ripemd160(enc.encode(msg))) === want, `RIPEMD-160 of "${msg.slice(0, 20)}" matches the published vector`);
}
for (const n of [55, 56, 63, 64, 119, 120, 200]) {
  const m = new Uint8Array(n).map((_, i) => (i * 7) & 255);
  let node = null;
  try { node = createHash("ripemd160").update(m).digest("hex"); } catch { node = null; }
  if (node) ok(B.hex(B.ripemd160(m)) === node, `RIPEMD-160 of ${n} bytes matches Node`);
}
const G = B.unhex("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");
ok(B.hex(B.hash160(G)) === "751e76e8199196d454941c45d1b3a323f1433bd6", "hash160 of the generator's public key matches BIP173");

console.log("addresses");
ok(B.segwitEncode("bc", 0, B.unhex("751e76e8199196d454941c45d1b3a323f1433bd6")) === "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4", "BIP173 P2WPKH address encodes");
ok(B.hex(B.outputScript("BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4", "main")) === "0014751e76e8199196d454941c45d1b3a323f1433bd6", "BIP173 upper-case address decodes to its script");
ok(B.hex(B.outputScript("bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0", "main")) === "512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798", "BIP350 taproot recipient decodes (bech32m)");
ok(B.hex(B.outputScript("1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2", "main")) === "76a91477bff20c60e522dfaa3350c39b030a5d004e839a88ac", "legacy P2PKH recipient decodes");
ok(B.hex(B.outputScript("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy", "main")) === "a914b472a266d0bd89c13706a4132ccfb16f7c3b9fcb87", "P2SH recipient decodes");
throws(() => B.outputScript("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5", "main"), /checksum/, "a mistyped segwit address is refused");
throws(() => B.outputScript("bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd", "main"), /checksum|bad/, "a v1 address with the old bech32 checksum is refused");
throws(() => B.outputScript("1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3", "main"), /checksum/, "a mistyped legacy address is refused");
throws(() => B.outputScript("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx", "main"), /not a Bitcoin address|bad/, "a test network address is refused on mainnet");

console.log("keys");
const zeros = new Uint8Array(32);
const words = toWords(zeros).join(" ");
ok(words === "abandon ".repeat(23) + "art", "OPEQ's 24 words are standard BIP39 words for the same entropy");
const seed = await B.bip39Seed(words);
ok(B.hex(seed) === pbkdf2Sync(words, "mnemonic", 2048, 64, "sha512").toString("hex"), "BIP39 seed matches Node's PBKDF2");
const m = await B.masterNode(B.unhex("000102030405060708090a0b0c0d0e0f"));
ok(m.key.toString(16) === "e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35" && B.hex(m.chain) === "873dff81c02f525623fd1fe5167eac3a55a049de3d314bb42ee227ffed37d508", "BIP32 vector 1 master key and chain code");
const c0 = await B.hardened(m, 0);
ok(c0.key.toString(16) === "edb2e14f9ee77d26dd93b4ecede8d16ed408ce149b6cd80b0715a2d911a0afea" && B.hex(c0.chain) === "47fdacbd0f1097043b78c63c20c34ef4ed9a111d980047ad16282c7ae6236141", "BIP32 vector 1 child m/0' key and chain code");

console.log("BIP143 signature hash");
const v143 = {
  version: 1, locktime: 0x11,
  inputs: [{ txid: "9f96ade4b41d5433f4eda31e1738ec2b36f6e7d1420d94a6af99801a88f7f7ff", vout: 0, sequence: 0xffffffee }, { txid: "8ac60eb9575db5b2d987e29f301b5b819ea83a5c6579d282d189cc04b8e151ef", vout: 1, sequence: 0xffffffff }],
  outputs: [{ value: 112340000n, script: B.unhex("76a9148280b37df378db99f66f85c95a783a76ac7a6d5988ac") }, { value: 223450000n, script: B.unhex("76a9143bde42dbee7e4dbe6a21b2d50ce2f0167faa815988ac") }],
};
const priv143 = 0x619c335025c7f4012e556c2a58b2506e30b8511b53ade95ea316fd8c3286feb9n;
const pkh143 = B.hash160(B.compressed(priv143));
ok(B.hex(pkh143) === "1d0f172a0ecb48aee1be1f2687d2963ae33f71a1", "BIP143 native P2WPKH example key hashes to the published program");
ok(B.hex(B.sighash(v143, 1, pkh143, 600000000n)) === "c37af31116d1b27caf68aae9e3ac82f1477929014d5b917657d0eb49478cb670", "BIP143 native P2WPKH signature hash matches the published vector");

console.log("wallet");
const w = await B.BtcWallet.fromMaster(zeros, "main", { address: async () => ({ funded: 0, spent: 0, balance: 0n }) });
const a0 = await w.key(0, 0), a1 = await w.key(0, 1), c = await w.key(1, 0);
ok(/^bc1q[0-9a-z]{38}$/.test(a0.address) && a0.address !== a1.address && a0.address !== c.address, `receive and change addresses are separate bc1q addresses (${a0.address})`);
const ws = await B.BtcWallet.fromMaster(zeros, "signet", { address: async () => ({ funded: 0, spent: 0, balance: 0n }) });
ok((await ws.key(0, 0)).address.startsWith("tb1q"), "signet addresses use tb1q");

console.log("spending");
const le = (v, n) => { const o = new Uint8Array(n); let x = BigInt(v); for (let i = 0; i < n; i++) { o[i] = Number(x & 255n); x >>= 8n; } return o; };
const txs = new Map();
let salt = 0;
function fund(addr, value, vout = 0) {
  const outs = [];
  for (let i = 0; i <= vout; i++) {
    const sc = i === vout ? B.outputScript(addr, "main") : B.unhex("0014" + "77".repeat(20));
    outs.push(B.hex(le(i === vout ? value : 1000n, 8)) + B.hex(Uint8Array.of(sc.length)) + B.hex(sc));
  }
  const h = "02000000" + "01" + B.hex(le(++salt, 32)) + "00000000" + "00" + "ffffffff" + B.hex(Uint8Array.of(outs.length)) + outs.join("") + "00000000";
  const t = B.readTx(B.unhex(h));
  txs.set(t.txid, h);
  return { txid: t.txid, vout, value, confirmed: true };
}
const coins = new Map();
let lieValue = null, hideFirst = false;
const api = {
  async address(a) { const l = coins.get(a) || []; return { funded: l.length ? 1 : 0, spent: a === exposedAddr ? 1 : 0, balance: 0n }; },
  async utxos(a) { let l = (coins.get(a) || []).map((c) => ({ ...c })); if (lieValue && l.length) l[0].value = lieValue; if (hideFirst) l = l.slice(1); return l; },
  async txHex(t) { if (!txs.has(t)) throw new Error("unknown tx"); return txs.get(t); },
};
const w2 = await B.BtcWallet.fromMaster(zeros, "main", api);
const r0 = (await w2.key(0, 0)).address, r1 = (await w2.key(0, 1)).address;
const exposedAddr = (await w2.key(0, 2)).address;
coins.set(r0, [fund(r0, 50000n), fund(r0, 30000n, 1)]);
coins.set(r1, [fund(r1, 400000n)]);
coins.set(exposedAddr, [fund(exposedAddr, 10000n, 2)]);
await w2.scan();
ok(w2.balance() === 490000n, "balance adds every coin on every address");
ok(w2.exposed().length === 1 && w2.exposed()[0].address === exposedAddr, "a coin on an address that already spent is flagged as exposed");
ok(w2.receiveAddress() !== r0 && w2.receiveAddress() !== r1, "a used address is never offered again for receiving");
const dest = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const p = await w2.plan(dest, 20000n, 10);
ok(p.touched[0] === exposedAddr, "exposed coins are moved first");
const byAddr = new Map();
for (const i of p.inputs) byAddr.set(i.address, (byAddr.get(i.address) || 0) + 1);
ok([...byAddr].every(([a, n]) => n === (coins.get(a) || []).length), "every address that is spent from is emptied completely, so no coin stays behind an exposed key");
ok(p.change && p.change.startsWith("bc1q") && !w2.view.some((r) => r.branch === 0 && r.address === p.change), "change goes to a fresh address on the change branch");
ok(p.inputs.reduce((s, i) => s + i.value, 0n) === p.send + p.fee + p.outputs.slice(1).reduce((s, o) => s + o.value, 0n), "inputs equal payment plus change plus fee");
const tx = B.signTx(p.inputs, p.outputs);
ok(/^02000000000100?/.test(tx.hex) && tx.vsize > 100, `the signed transaction is segwit version 2 (${tx.vsize} vB)`);
ok(B.readTx(B.unhex(tx.hex)).txid === tx.txid, "the transaction parser computes the same id as the signer, witness stripped");
const sw = await w2.plan(dest, 0n, 10, true);
ok(sw.outputs.length === 1 && sw.send + sw.fee === 490000n, "sweep sends everything with no change");
const rejects = async (f, re, m) => { try { await f(); ok(false, m + " (not refused)"); } catch (e) { ok(re.test(e.message), `${m}: ${e.message.slice(0, 90)}`); } };
await rejects(() => w2.plan(r0, 1000n, 5), /reuse/, "sending to one of the wallet's own addresses is refused");
await rejects(() => w2.plan(r0.toUpperCase(), 1000n, 5), /reuse/, "the same address in upper case is refused too");
await rejects(() => w2.plan(dest, 10n, 5), /below/, "an amount below dust is refused");
await rejects(() => w2.plan("1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2", 400n, 5), /below/, "dust follows the address type: 400 sats to a legacy address is refused");
await rejects(() => w2.plan("bc1pfeessrawgf", 10000n, 5), /not supported/, "an anyone-can-spend anchor address is refused");
await rejects(() => w2.plan(dest, 20000n, 2000), /fee rate/, "a fee rate far above normal is refused");
lieValue = 5n;
w2.verified.clear();
await w2.scan();
await rejects(() => w2.plan(dest, 1000n, 5), /misreported the amount/, "a server that lies about a coin's amount is caught against the real transaction before signing");
lieValue = null;
hideFirst = true;
const hiding = await B.BtcWallet.fromMaster(zeros, "main", new B.Network([api, { ...api, utxos: async (a) => (coins.get(a) || []).map((c) => ({ ...c })) }]));
hideFirst = true;
await hiding.scan();
ok(hiding.balance() === 490000n, "a coin one server hides is still found through the other");
hideFirst = false;

console.log("pending spends");
const store = [];
let revealedStore = [];
w2.store = { loadPending: () => store.slice(), savePending: (l) => { store.length = 0; store.push(...l); }, loadRevealed: () => revealedStore.slice(), saveRevealed: (l) => { revealedStore = l.slice(); } };
await w2.scan();
const pp = await w2.plan(dest, 20000n, 10);
const signed = w2.sign(pp);
ok(store.length === 1 && store[0].txid === signed.txid, "a signed spend is recorded before it is sent");
await w2.scan();
ok(w2.view.every((r) => r.coins.every((c) => !pp.inputs.some((i) => i.txid === c.txid && i.vout === c.vout))), "coins of a spend that is still waiting are not offered again");
ok(w2.view.find((r) => r.address === pp.change).used && w2.fresh(1).address !== pp.change, "its change address is not handed out again");
for (const i of pp.inputs) coins.set(i.address, (coins.get(i.address) || []).filter((c) => !(c.txid === i.txid && c.vout === i.vout)));
await w2.scan();
ok(store.length === 0, "once its coins are gone from the network the record is cleared");

console.log("private sending");
const seen = [];
globalThis.fetch = async (url, init) => {
  seen.push({ url: String(url), init });
  if (String(url).endsWith("/transactions")) return { ok: true, status: 200, json: async () => ({ status: "success", message: globalThis.__txid }) };
  return { ok: true, status: 200, json: async () => ({ transaction: { txid: globalThis.__txid, status: { confirmed: false } }, is_next_block: true }) };
};
coins.set(r1, [fund(r1, 400000n)]);
await w2.scan();
const p2 = await w2.plan(dest, 20000n, 10);
globalThis.__txid = B.signTx(p2.inputs, p2.outputs).txid;
const sent = await w2.send(p2, { private: true });
const body = JSON.parse(seen[0].init.body);
ok(sent.private && seen[0].url === "https://slipstream.mara.com/api/transactions" && Object.keys(body).join() === "tx_hex" && body.tx_hex === sent.hex, "a private send goes only to the miner service, with the raw transaction and nothing that identifies the user");
const st = await new B.Slipstream().status(sent.txid);
ok(st.known && !st.confirmed && st.nextBlock, "the status of a private send can be followed");
globalThis.__txid = "ab".repeat(32);
await rejects(() => w2.broadcast(sent, { private: true }), /different transaction id/, "a miner service that reports another transaction id is not trusted");
await rejects(() => ws.broadcast(sent, { private: true }), /mainnet only/, "private sending is refused off mainnet");
w2.wipe();
await rejects(() => w2.key(0, 99), /locked/, "after lock the wallet holds no keys");

console.log("second attack round");
const shared = { p: [], r: [] };
const storeOf = () => ({ loadPending: () => JSON.parse(JSON.stringify(shared.p)), savePending: (l) => { shared.p = JSON.parse(JSON.stringify(l)); }, loadRevealed: () => shared.r.slice(), saveRevealed: (l) => { shared.r = l.slice(); } });
const c5 = new Map();
const api5 = {
  async address(a) { const l = c5.get(a) || []; return { funded: l.length ? 1 : 0, spent: 0, balance: 0n }; },
  async utxos(a) { return (c5.get(a) || []).map((c) => ({ ...c })); },
  async txHex(t) { return txs.get(t); },
};
const winA = await B.BtcWallet.fromMaster(zeros, "main", api5), winB = await B.BtcWallet.fromMaster(zeros, "main", api5);
winA.store = storeOf(); winB.store = storeOf();
const sa0 = (await winA.key(0, 0)).address;
c5.set(sa0, [fund(sa0, 300000n)]);
await winA.scan(); await winB.scan();
const pA = await winA.plan(dest, 10000n, 5);
winA.sign(pA);
await winB.scan();
await rejects(() => winB.plan(dest, 10000n, 5), /no confirmed bitcoin/, "a spend signed in one window reserves its coins for every other window");
ok(winB.fresh(1).address !== pA.change, "and its change address is not reused by the other window");
ok(winB.view.find((r) => r.address === sa0).exposed === false && shared.r.includes(sa0), "the spent address is remembered as revealed");
c5.set(sa0, [...c5.get(sa0), fund(sa0, 7000n)]);
await winB.scan();
ok(winB.exposed().some((r) => r.address === sa0), "a coin arriving later on a revealed address is flagged even before the network counts the spend");

const honest = { ...api5 }, liar = { ...api5, utxos: async (a) => [...(c5.get(a) || []).map((c) => ({ ...c })), ...(a === b0 ? [fund(b0, 999n)] : [])] };
const b0 = (await winA.key(0, 3)).address;
c5.set(b0, [fund(b0, 50000n)]);
const two = await B.BtcWallet.fromMaster(zeros, "main", new B.Network([liar, honest]));
await two.scan();
ok(two.doubtful().some((r) => r.address === b0) && !two.spendable().some((r) => r.address === b0), "an address the two servers disagree about is never spent from, so a planted coin cannot leak its key");

const flood = { ...api5, utxos: async (a) => { if (a === b0) throw new Error("the Bitcoin network service returned a malformed coin list"); return (c5.get(a) || []).map((c) => ({ ...c })); } };
const wf = await B.BtcWallet.fromMaster(zeros, "main", flood);
await wf.scan();
ok(wf.doubtful().some((r) => r.address === b0 && r.unavailable) && wf.balance() > 0n, "an address flooded with dust is set aside and the rest of the wallet still works");

const u0 = (await winA.key(0, 4)).address;
c5.set(u0, [{ ...fund(u0, 80000n), confirmed: false }]);
const wu = await B.BtcWallet.fromMaster(zeros, "main", api5);
await wu.scan();
ok(wu.view.find((r) => r.address === u0).balance === 0n && wu.incoming() >= 80000n, "someone else's unconfirmed coin is shown as incoming and never spent");

const feeNet = new B.Network([{ feeRate: async () => 2 }, { feeRate: async () => 40 }]);
ok((await feeNet.feeRate()) === 40, "the higher of the two fee estimates is used, so one server cannot make a spend stall");
const testFeeNet = new B.Network([{ feeRate: async () => 1 }, { feeRate: async () => 3900 }], 300, true);
ok((await testFeeNet.feeRate()) === 3, "on a test network one server's absurd estimate is held to three times the other");
const loneTestNet = new B.Network([{ feeRate: async () => { throw new Error("blocked"); } }, { feeRate: async () => 3900 }], 300, true);
ok((await loneTestNet.feeRate()) === B.TEST_MAX_FEE_RATE, "on a test network a lone absurd estimate is capped at the test maximum");
const coin = { txid: "ab".repeat(32), vout: 0, value: 5000n, confirmed: true };
const lone = await new B.Network([{ utxos: async () => { throw new Error("429"); } }, { utxos: async () => [coin] }], 300, true).coins("x");
const loneMain = await new B.Network([{ utxos: async () => { throw new Error("429"); } }, { utxos: async () => [coin] }]).coins("x");
ok(lone.agreed && lone.complete && lone.coins.length === 1 && !loneMain.complete, "a test network spends on one server's answer; mainnet still waits for both");
const wbad = await B.BtcWallet.fromMaster(zeros, "main", api5);
wbad.setPending([{ txid: "aa".repeat(32), inputs: ["x"], change: null, at: 1 }, { txid: "bb".repeat(32), inputs: ["cc".repeat(32) + ":0"], change: { evil: 1 }, at: 1 }, { txid: "dd".repeat(32), inputs: ["ee".repeat(32) + ":1"], change: null, at: Date.now() + 1e12 }]);
ok(wbad.pending.length === 1 && wbad.pending[0].at <= Date.now(), "malformed pending records are dropped and a future time is clamped");

globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ is_success: false, message: "Requested transaction is invalid" }) });
const nf = await new B.Slipstream().status("ab".repeat(32));
ok(nf.definite && !nf.known, "the miner service saying it never saw a transaction is a definite answer");
globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => null });
await rejects(() => new B.Slipstream().status("ab".repeat(32)), /answered 503/, "a miner service error is not mistaken for 'never seen'");
let te = null;
try { await new B.Slipstream().submit("00", "ab".repeat(32)); } catch (e) { te = e; }
ok(te && te.transport && !te.refused, "an overloaded miner service counts as 'may have arrived', not as a refusal");
globalThis.fetch = async () => ({ ok: false, status: 400, json: async () => ({ status: "error", message: "min fee not met" }) });
te = null;
try { await new B.Slipstream().submit("00", "ab".repeat(32)); } catch (e) { te = e; }
ok(te && te.refused && !te.transport, "an explicit refusal is recognised as one");

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
