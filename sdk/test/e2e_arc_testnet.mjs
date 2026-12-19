import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vault, verifyEvmExecute, hexToBytes } from "../index.js";
import { FileStore } from "../filestore.js";

const CHAIN = 5042002;
const RPC = process.argv[2] || "https://rpc.testnet.arc.io";
const CHECK = "https://rpc.testnet.arc.io";
const USDC = "0x3600000000000000000000000000000000000000";
const DIR = process.argv[3] || join(tmpdir(), "opeq-arc-testnet");
const PASS = "arc testnet smoke";
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.log("FAIL", n); } };
const rpc = async (m, p) => { const j = await (await fetch(CHECK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: m, params: p }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
const tokBal = async (a) => BigInt(await rpc("eth_call", [{ to: USDC, data: "0x70a08231" + a.slice(2).padStart(64, "0") }, "latest"]));
const nat = async (a) => BigInt(await rpc("eth_getBalance", [a, "latest"]));
const hex = (b) => Buffer.from(b).toString("hex");
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const addr = (a) => a.slice(2).toLowerCase().padStart(64, "0");

const store = await FileStore.open(DIR);
const vault = new Vault({ rpcUrl: "http://127.0.0.1:1", network: "devnet", store });
const idFile = DIR + "/id.txt";
let id;
if (existsSync(idFile)) id = readFileSync(idFile, "utf8").trim();
else { id = (await vault.create(PASS)).id; writeFileSync(idFile, id); }
const acct = await vault.open(id, PASS);
console.log("     building key trees, about a minute");
const evm = await acct.evm(CHAIN, { rpcUrl: RPC, checkUrl: CHECK });
console.log("     GAS KEY  (fund this from the faucet):", evm.feeAddress);
console.log("     ACCOUNT  :", evm.address);
const t0 = Date.now();
while ((await nat(evm.feeAddress)) < 3n * 10n ** 18n) {
  if (Date.now() - t0 > 60 * 60 * 1000) { console.log("FAIL no funding within an hour"); process.exit(1); }
  await new Promise((r) => setTimeout(r, 15000));
}
console.log("     gas key funded:", Number(await nat(evm.feeAddress)) / 1e18, "USDC");
ok((await nat(evm.feeAddress)) === (await tokBal(evm.feeAddress)) * 10n ** 12n, "the native balance and the USDC token balance of the gas key are the same money (18 vs 6 decimals)");
const s0 = await evm.status();
if (s0.state !== "ready") {
  const steps = [];
  const st = await evm.setup(null, (x) => steps.push(x));
  ok(st === "ready", `setup finished on Arc testnet, paying gas in USDC (${steps.length} steps)`);
}
ok((await rpc("eth_getCode", [evm.address, "latest"])).length > 2, "the OPEQ account contract exists on Arc testnet");
if ((await nat(evm.address)) < 2n * 10n ** 18n) await evm.c.sendTx(evm.address, new Uint8Array(0), 2n * 10n ** 18n);
const accNat = await nat(evm.address);
ok(accNat >= 2n * 10n ** 18n && accNat === (await tokBal(evm.address)) * 10n ** 12n, "the account received 2 USDC as native coin, and the token view shows the same");
const bob = "0x0000000000000000000000000000000000000b0b", carol = "0x00000000000000000000000000000000000ca401";
const b0 = await nat(bob);
let hash = null;
await evm.send(bob, 5n * 10n ** 17n, (h) => { hash = h; });
ok((await nat(bob)) - b0 === 5n * 10n ** 17n, "a hash-signed native send moved 0.5 USDC");
ok((await tokBal(bob)) * 10n ** 12n === (await nat(bob)), "the receiver's USDC token balance moved with it");
const tx = await rpc("eth_getTransactionByHash", [hash]);
const chainSt = await evm.c.chainState();
ok(!!verifyEvmExecute(hexToBytes(tx.input), { chainId: CHAIN, account: evm.address, epoch: chainSt.epoch, pubSeed: hexToBytes(chainSt.pubSeed), root: hexToBytes(chainSt.root) }), "the send verifies offline against the on-chain key root");
const c0 = await nat(carol), a1 = await nat(evm.address);
await evm.execute([{ to: USDC, value: 0n, data: "0xa9059cbb" + addr(carol) + word(250000n) }]);
ok((await nat(carol)) - c0 === 25n * 10n ** 16n, "an ERC-20 transfer of 0.25 USDC through 0x3600 arrived as 0.25 native USDC");
ok(a1 - (await nat(evm.address)) === 25n * 10n ** 16n, "and it left the account's native balance, the same money");
await evm.execute([{ to: USDC, value: 0n, data: "0x095ea7b3" + addr(evm.feeAddress) + word(100000n) }]);
const allow = BigInt(await rpc("eth_call", [{ to: USDC, data: "0xdd62ed3e" + addr(evm.address) + addr(evm.feeAddress) }, "latest"]));
ok(allow === 100000n, "approve on 0x3600 sets an allowance of 0.1 USDC");
const g0 = await nat(evm.address);
const r = await evm.c.sendTx(USDC, hexToBytes("0x23b872dd" + addr(evm.address) + addr(carol) + word(100000n)), 0n);
ok(g0 - (await nat(evm.address)) === 10n ** 17n, "a third party's transferFrom on 0x3600 takes native USDC from the account, as Relay's deposit would");
const w0 = await nat(bob);
await evm.send(bob, 1n);
ok((await nat(bob)) - w0 === 1n, "a 1-wei native send works, below what the 6-decimal view can show");
await evm.rekey();
await evm.send(bob, 2n);
ok((await nat(bob)) - w0 === 3n, "a send after a rekey works on Arc testnet");
console.log(`\n${pass} passed, ${fail} failed`);
evm.close(); acct.close();
process.exit(fail ? 1 : 0);
