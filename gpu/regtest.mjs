import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";

const bin = process.env.BITCOIN_BIN || process.env.HOME + "/btccore/bitcoin-32.1/bin";
const datadir = process.env.BITCOIN_DATADIR || process.env.HOME + "/btccore/regtest";
const cli = (...a) => execFileSync(bin + "/bitcoin-cli", ["-datadir=" + datadir, ...a], { encoding: "utf8" }).trim();
const w = (...a) => cli("-rpcwallet=test", ...a);
const j = (x) => JSON.parse(x);
const [cmd, file, extra] = process.argv.slice(2);

if (cmd === "setup") {
  const master = randomBytes(32);
  const index = 0, amount = 50_000_000n, feeRate = 2;
  const hotAddr = w("getnewaddress", "", "bech32");
  const hot = L.unhex(j(w("getaddressinfo", hotAddr)).scriptPubKey);
  const plan = QV.plan({ total: amount, tranches: 1, feeRate, hotScripts: [hot] });
  const vaultOut = QV.fundingOutputs(master, index, plan)[0];
  const u = j(w("listunspent")).find((x) => x.amount >= 1 && x.desc.startsWith("wpkh"));
  w("lockunspent", "false", JSON.stringify([{ txid: u.txid, vout: u.vout }]));
  const change = L.unhex(j(w("getaddressinfo", w("getnewaddress", "", "bech32"))).scriptPubKey);
  const inSats = BigInt(Math.round(u.amount * 1e8));
  const unsigned = { version: 2, locktime: 0, ins: [{ txid: L.unhex(u.txid).reverse(), vout: u.vout, scriptSig: new Uint8Array(0), sequence: 0xfffffffd }], outs: [vaultOut, { value: inSats - amount - 30_000n, script: change }] };
  const signed = j(w("signrawtransactionwithwallet", L.hex(L.serializeLegacy(unsigned))));
  const dec = j(cli("decoderawtransaction", signed.hex));
  if (dec.txid !== QV.txid(unsigned)) throw new Error("txid changed after signing");
  writeFileSync(file, JSON.stringify({ master: L.hex(master), index, amount: String(amount), feeRate, hot: L.hex(hot), fundingUnsignedHex: L.hex(L.serializeLegacy(unsigned)), fundingSignedHex: signed.hex, fundingTxid: dec.txid }, null, 1));
  console.log(`regtest setup written; funding ${dec.txid} is signed but NOT broadcast`);
} else if (cmd === "finish") {
  const setup = JSON.parse(readFileSync(file, "utf8"));
  const wd = readFileSync(extra, "utf8").trim();
  const addr = w("getnewaddress", "", "bech32");
  const conf = () => { try { return j(cli("getrawtransaction", setup.fundingTxid, "true")).confirmations || 0; } catch { return 0; } };
  if (!conf()) {
    try { cli("sendrawtransaction", setup.fundingSignedHex); } catch (e) { if (!/already|known/.test(String(e.stderr))) throw e; }
    cli("generatetoaddress", "1", addr);
  }
  console.log("funding confirmations:", conf());
  const res = j(cli("generateblock", addr, JSON.stringify([wd])));
  const block = j(cli("getblock", res.hash));
  const wtx = j(cli("decoderawtransaction", wd));
  console.log(`withdrawal ${wtx.txid} mined in block ${block.height} (${block.tx.length} txs): ${block.tx.includes(wtx.txid) ? "CONFIRMED by Bitcoin Core consensus" : "missing"}`);
  console.log("hot address received:", wtx.vout[0].value, "BTC");
} else console.log("usage: node gpu/regtest.mjs setup <setup.json> | finish <setup.json> <withdrawal.hex>");
