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
const coins = new Map();
const api = {
  async address(a) { const l = coins.get(a) || []; return { funded: l.length ? 1 : 0, spent: a === exposedAddr ? 1 : 0, balance: l.reduce((s, x) => s + x.value, 0n) }; },
  async utxos(a) { return coins.get(a) || []; },
};
const w2 = await B.BtcWallet.fromMaster(zeros, "main", api);
const r0 = (await w2.key(0, 0)).address, r1 = (await w2.key(0, 1)).address;
const exposedAddr = (await w2.key(0, 2)).address;
coins.set(r0, [{ txid: "11".repeat(32), vout: 0, value: 50000n }, { txid: "22".repeat(32), vout: 1, value: 30000n }]);
coins.set(r1, [{ txid: "33".repeat(32), vout: 0, value: 400000n }]);
coins.set(exposedAddr, [{ txid: "44".repeat(32), vout: 2, value: 10000n }]);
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
const sw = await w2.plan(dest, 0n, 10, true);
ok(sw.outputs.length === 1 && sw.send + sw.fee === 490000n, "sweep sends everything with no change");
await (async () => { try { await w2.plan(r0, 1000n, 5); ok(false, "self send refused"); } catch (e) { ok(/reuse/.test(e.message), "sending to one of the wallet's own addresses is refused"); } })();
await (async () => { try { await w2.plan(dest, 10n, 5); ok(false, "dust refused"); } catch (e) { ok(/below/.test(e.message), "an amount below dust is refused"); } })();

console.log("private sending");
const seen = [];
globalThis.fetch = async (url, init) => {
  seen.push({ url: String(url), init });
  if (String(url).endsWith("/transactions")) return { ok: true, status: 200, json: async () => ({ status: "success", message: globalThis.__txid }) };
  return { ok: true, status: 200, json: async () => ({ transaction: { txid: globalThis.__txid, status: { confirmed: false } }, is_next_block: true }) };
};
const pp = await w2.plan(dest, 20000n, 10);
globalThis.__txid = B.signTx(pp.inputs, pp.outputs).txid;
const sent = await w2.send(pp, { private: true });
const body = JSON.parse(seen[0].init.body);
ok(sent.private && seen[0].url === "https://slipstream.mara.com/api/transactions" && Object.keys(body).join() === "tx_hex" && body.tx_hex === sent.hex, "a private send goes only to the miner service, with the raw transaction and nothing that identifies the user");
const st = await new B.Slipstream().status(sent.txid);
ok(st.known && !st.confirmed && st.nextBlock, "the status of a private send can be followed");
globalThis.__txid = "ab".repeat(32);
await (async () => { try { await w2.send(pp, { private: true }); ok(false, "wrong id refused"); } catch (e) { ok(/different transaction id/.test(e.message), "a miner service that reports another transaction id is not trusted"); } })();
await (async () => { try { await ws.send(pp, { private: true }); ok(false, "signet private refused"); } catch (e) { ok(/mainnet only/.test(e.message), "private sending is refused off mainnet"); } })();

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
