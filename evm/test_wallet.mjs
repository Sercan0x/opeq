import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { EvmChain, checkAddress, parseUnits, formatUnits, takeoverPlan } from "../web/lib/evmwallet.js";
import { MemoryStore } from "../web/lib/vaultstore.js";
import { bytesToHex } from "../web/lib/evmtx.js";
import { localCompute } from "../web/lib/compute.js";
import { sha256 } from "../web/lib/sha256.js";
import * as E from "../web/lib/evmwots.js";
import { encodeErc20Transfer } from "../web/lib/evmwots.js";

const BOOT_PIN = "16573a931ff597c4fa8c5f0ecb9c3e5404ea37c2534c2191715bd3d276f856e6";
const RPC = process.argv[2] || "http://127.0.0.1:8549";
const ANVIL0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const CHAIN = { chainId: 31337, name: "Local test", symbol: "ETH", rpc: RPC };
const enc = new TextEncoder();
const cast = (cmd, ...a) => execFileSync(process.env.HOME + "/.foundry/bin/cast", [cmd, "--rpc-url", RPC, ...a], { encoding: "utf8" }).trim();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok  ", m); } else { fail++; console.log("  FAIL", m); } };
async function throws(p, re, m) {
  try { await p; ok(false, m + " (did not throw)"); } catch (e) { ok(re.test(e.message), `${m}: ${e.message.slice(0, 110)}`); }
}

const master = sha256(enc.encode("opeq evm wallet test master"));
const macKey = await crypto.subtle.importKey("raw", sha256(enc.encode("mac")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const device = (store) => new EvmChain({ chain: CHAIN, store, macKey, vaultId: "vaultA", master: master.slice(), compute: localCompute });

const storeA = new MemoryStore(), storeB = new MemoryStore();
const A = device(storeA);
const steps = [];

console.log("helpers");
ok(checkAddress("0x52908400098527886E0F7030069857D2E4169EE7") === "0x52908400098527886e0f7030069857d2e4169ee7", "checksummed address accepted");
await throws(Promise.resolve().then(() => checkAddress("0x52908400098527886E0F7030069857D2E4169Ee7")), /checksum/, "bad checksum rejected");
await throws(Promise.resolve().then(() => checkAddress("0x0000000000000000000000000000000000000000")), /zero address/, "zero address rejected");
ok(parseUnits("0.01", 18) === 10n ** 16n && formatUnits(1234500000000000000n, 18) === "1.2345", "amount parse and format");
await throws(Promise.resolve().then(() => parseUnits("1.1234567", 6)), /decimals/, "too many decimals rejected");

console.log("identity");
let t0 = Date.now();
await A.loadIdentity(null);
console.log("  identity tree", Date.now() - t0, "ms, account", A.account);
const A2 = device(storeA);
t0 = Date.now();
await A2.loadIdentity(null);
ok(A2.account === A.account && Date.now() - t0 < 1000, "saved identity gives the same account without rebuilding");
const idRec = await storeA.get("vaultA:evm:id:" + E.factoryAddress());
storeA.m.set("vaultA:evm:id:" + E.factoryAddress(), { ...idRec, root: "0x" + "ab".repeat(16) });
await throws(device(storeA).loadIdentity(null), /modified outside opeq/, "identity record edited outside opeq is refused");
storeA.m.set("vaultA:evm:id:" + E.factoryAddress(), idRec);
const other = new EvmChain({ chain: CHAIN, store: storeA, macKey, vaultId: "vaultA", master: sha256(enc.encode("other words")), compute: localCompute });
await throws(other.loadIdentity(null), /does not match/, "identity saved for other words is refused");

console.log("setup");
let s = await A.status();
ok(s.state === "setup", "fresh account needs setup");
await throws(A.setup(null), /gas key needs about/, "setup with an empty gas key explains what to fund");
cast("send", A.feeAddress, "--value", "2ether", "--private-key", ANVIL0);
cast("send", A.account, "--value", "1ether", "--private-key", ANVIL0);
ok((await A.status()).bal === 10n ** 18n, "funds arrive at the account address before it exists");
t0 = Date.now();
s = await A.setup(null, (m) => steps.push(m));
console.log("  setup took", Date.now() - t0, "ms:", steps.join(" / "));
ok(s.state === "ready" && s.st.epoch === 2 && s.st.pubSeed !== A.bootPubSeed() && s.left === E.EXEC_LIMIT, `account ready on a private tree (epoch 2), ${E.EXEC_LIMIT} keys left`);
const again = await localCompute.run("evmBoot", { master: master.slice(), chainId: CHAIN.chainId, account: A.account });
const again2 = await localCompute.run("evmBoot", { master: master.slice(), chainId: CHAIN.chainId, account: A.account });
ok(Buffer.from(again.calldata).equals(Buffer.from(again2.calldata)), "bootstrap signature is identical on every retry");

console.log("send ETH");
const poor = new EvmChain({ chain: CHAIN, store: storeA, macKey, vaultId: "vaultA", master: master.slice(), compute: localCompute });
await poor.loadIdentity(null);
poor.feeAddress = "0x00000000000000000000000000000000000dead1";
const leafBefore = (await poor.status()).r.next_leaf;
await throws(poor.execute([{ to: "0x000000000000000000000000000000000000b0b5", value: 1n, data: new Uint8Array(0) }]), /Nothing was signed/, "empty gas key stops the send before signing");
ok((await poor.status()).r.next_leaf === leafBefore, "no key was used up by the refused send");
const bob = "0x000000000000000000000000000000000000b0b5";
let hashSeen = null;
const r1 = await A.execute([{ to: bob, value: 10n ** 17n, data: new Uint8Array(0) }], (h) => (hashSeen = h));
ok(hashSeen === r1.hash, "hash reported before confirmation");
ok(BigInt(cast("balance", bob)) === 10n ** 17n, `bob got 0.1 ETH (gas ${r1.gasUsed})`);
s = await A.status();
ok(s.r.next_leaf === 1 && s.st.next === 1 && s.left === E.EXEC_LIMIT - 1, "counter moved locally and on chain");

console.log("interrupted signing burns the key, never reuses it");
const realSend = A.sendTx.bind(A);
A.sendTx = async () => { throw new Error("simulated crash after signing"); };
await throws(A.execute([{ to: bob, value: 1n, data: new Uint8Array(0) }]), /simulated crash/, "send interrupted after the signature was made");
A.sendTx = realSend;
s = await A.status();
ok(s.r.next_leaf === 2 && s.st.next === 1, "leaf 1 stays burned in the local record");
await A.execute([{ to: bob, value: 1n, data: new Uint8Array(0) }]);
s = await A.status();
ok(s.st.next === 3, "next send skipped to leaf 2 and the chain accepted it");

console.log("ERC-20");
const tokArt = JSON.parse(readFileSync(new URL("./out/Harness.sol/MockToken.json", import.meta.url)));
const deployed = JSON.parse(cast("send", "--private-key", ANVIL0, "--json", "--create", tokArt.bytecode.object));
const token = deployed.contractAddress;
cast("send", token, "mint(address,uint256)", A.account, "1000", "--private-key", ANVIL0);
const tk = await A.token(token);
ok(tk.balance === 1000n, `token read: balance ${tk.balance}, decimals ${tk.decimals}, symbol ${tk.symbol}`);
await A.execute([{ to: token, value: 0n, data: encodeErc20Transfer(bob, 250n) }]);
ok((await A.token(token)).balance === 750n, "token transfer signed and landed");
await throws(A.token(bob), /no contract/, "token lookup on an address with no contract is refused");

console.log("gas key top-up");
ok((await A.topupPlan(0n)) === 0n, "no top-up while the gas key holds enough");
cast("rpc", "anvil_setBalance", A.feeAddress, "0x" + (2n * 10n ** 15n).toString(16));
const top = await A.topupPlan(10n ** 16n);
const accBefore = (await A.status()).bal;
ok(top > 0n && top <= (accBefore - 10n ** 16n) / 4n, `top-up planned: ${formatUnits(top, 18, 8)} ETH, at most a quarter of what is left`);
const feeBefore = BigInt(cast("balance", A.feeAddress));
const rt = await A.execute([{ to: bob, value: 10n ** 16n, data: new Uint8Array(0) }, { to: A.feeAddress, value: top, data: new Uint8Array(0) }]);
const feeAfter = BigInt(cast("balance", A.feeAddress));
ok(feeAfter > feeBefore && feeAfter - feeBefore < top, `gas key refilled inside the same transaction (gas ${rt.gasUsed})`);
ok((await A.topupPlan(0n)) === 0n, "no further top-up needed");
cast("rpc", "anvil_setBalance", A.feeAddress, "0x" + (2n * 10n ** 18n).toString(16));

console.log("tampered local record");
const raw = await storeA.get(A.key);
storeA.m.set(A.key, { ...raw, next_leaf: 0 });
await throws(A.execute([{ to: bob, value: 1n, data: new Uint8Array(0) }]), /modified outside opeq/, "counter rolled back outside opeq is refused");
storeA.m.set(A.key, raw);
await throws(storeA.put({ ...raw, next_leaf: 0 }), /backwards/, "store refuses to move the counter backwards");

console.log("second device");
const B = device(storeB);
await B.loadIdentity(null);
s = await B.status();
ok(s.state === "other", "a recovered copy does not sign until Use on this device");
await throws(B.execute([{ to: bob, value: 1n, data: new Uint8Array(0) }]), /Use on this device/, "send from the second device is refused");
t0 = Date.now();
await B.takeover(null);
s = await B.status();
ok(s.state === "ready" && s.st.epoch === 3, `takeover moved the account to the second device's tree (${Date.now() - t0} ms)`);
ok((await A.status()).state === "other", "first device sees it is no longer the signer");
await throws(A.execute([{ to: bob, value: 1n, data: new Uint8Array(0) }]), /Use on this device/, "first device refuses to sign");
await B.execute([{ to: bob, value: 5n, data: new Uint8Array(0) }]);
ok((await B.status()).st.next === 1, "second device sends");

console.log("rekey");
const before = (await B.status()).st.root;
await B.rekey(null);
s = await B.status();
ok(s.state === "ready" && s.st.epoch === 4 && s.st.root !== before && s.left === E.EXEC_LIMIT, "rekey moved to a fresh tree, same address");
await B.execute([{ to: bob, value: 7n, data: new Uint8Array(0) }]);
ok((await B.status()).st.next === 1, "send after rekey");

console.log("takeover retries never reuse a key");
const C = device(new MemoryStore());
await C.loadIdentity(null);
const D = device(new MemoryStore());
await D.loadIdentity(null);
const realC = C.sendTx.bind(C);
const sentBy = (dev) => { const got = []; dev.sendTx = async (to, data) => { got.push(bytesToHex(data)); throw new Error("simulated stuck takeover"); }; return got; };
const gotC = sentBy(C), gotD = sentBy(D);
const leafOf = (hex) => Number(BigInt("0x" + hex.slice(2 + 8 + 64 * 2, 2 + 8 + 64 * 3)));
const warp = (s) => { cast("rpc", "evm_increaseTime", String(s)); cast("rpc", "evm_mine"); };
await throws(C.takeover(null), /simulated stuck/, "takeover attempt 1 interrupted");
await throws(C.takeover(null), /simulated stuck/, "takeover attempt 2 in the same half hour interrupted");
await throws(D.takeover(null), /simulated stuck/, "another device tries in the same half hour");
ok(gotC[0] === gotC[1] && gotC[0] === gotD[0], "every try in one half hour signs exactly the same message, so a shared key reveals nothing new");
const first = leafOf(gotC[0]);
ok(first >= 968 && first < 1024, `takeover key ${first} is in the takeover range`);
warp(1800);
await throws(D.takeover(null), /simulated stuck/, "the other device tries half an hour later");
ok(leafOf(gotD[1]) !== first && gotD[1] !== gotC[0], `half an hour later a different key is used (${leafOf(gotD[1])})`);
const plans = new Set();
for (let i = 0; i < 56; i++) plans.add(takeoverPlan(1_800_000_000 + i * 1800).leaf);
ok(plans.size === 56 && [...plans].every((l) => l >= 968 && l < 1024), "56 half hours in a row use 56 different takeover keys");
ok(takeoverPlan(1_800_000_000).leaf === takeoverPlan(1_800_000_000 + 56 * 1800).leaf, "after 28 hours the plan comes back to the same key");
warp(55 * 1800);
await throws(D.takeover(null), /already used the takeover key for this half hour/, "after 28 hours the same key comes round and the copy refuses instead of signing it again");
await throws(C.takeover(null), /already used the takeover key for this half hour/, "the first device refuses it too");
C.sendTx = realC;
const Bs = await B.status();
ok(Bs.state === "ready", "the real signer is unaffected by the stuck takeovers");

console.log("owner rekey stays below the takeover range");
const own = await B.store.get(B.key);
await B.store.put({ ...own, next_leaf: 967 });
await B.put({ ...(await B.store.get(B.key)) });
const leafSeen = [];
const realB = B._rekey.bind(B);
B._rekey = async (r, leaf) => { leafSeen.push(leaf); throw new Error("stop"); };
await throws(B.rekey(null), /stop/, "owner rekey at the edge");
await throws(B.rekey(null), /no keys left/, "owner rekey refuses to enter the takeover range");
ok(leafSeen.join() === "967", `owner rekey used leaf ${leafSeen.join()}`);
B._rekey = realB;

console.log("bootstrap: only the copy whose own bootstrap lands signs");
const master2 = sha256(enc.encode("opeq evm wallet test master 2"));
const dev2 = (store) => new EvmChain({ chain: CHAIN, store, macKey, vaultId: "vault2", master: master2.slice(), compute: localCompute });
const X = dev2(new MemoryStore()), Y = dev2(new MemoryStore());
await X.loadIdentity(null); await Y.loadIdentity(null);
cast("send", X.feeAddress, "--value", "1ether", "--private-key", ANVIL0);
const realX = X.sendTx.bind(X);
X.sendTx = async (to, data, value, gas, onHash) => { if (to === X.account && data.length > 400) throw new Error("simulated lost bootstrap"); return realX(to, data, value, gas, onHash); };
await throws(X.setup(null), /lost bootstrap/, "X's bootstrap never reached the chain");
X.sendTx = realX;
await Y.setup(null);
const ys = await Y.status();
ok(ys.state === "ready" && ys.st.epoch === 2, "Y set up and ended on its own private tree");
ok((await X.status()).state === "other", "X does not sign, it must take over");
const boot = await localCompute.run("evmBoot", { master: master.slice(), chainId: CHAIN.chainId, account: A.account });
const { createHash } = await import("node:crypto");
const pin = createHash("sha256").update(boot.calldata).digest("hex");
ok(pin === BOOT_PIN, `bootstrap calldata pinned (${pin.slice(0, 16)}…): changing it would let one slot key sign two messages`);

console.log("someone else submits the signed transaction first");
cast("send", Y.account, "--value", "1ether", "--private-key", ANVIL0);
const realSendB = Y.sendTx.bind(B);
Y.sendTx = async (to, data, value, gas, onHash) => {
  if (to !== Y.account) return realSendB(to, data, value, gas, onHash);
  const before = BigInt(cast("balance", bob));
  cast("send", Y.account, "0x" + Buffer.from(data).toString("hex"), "--private-key", ANVIL0);
  const e = new Error("the transaction failed on chain (0xabc)"); e.hash = "0xabc"; e.reverted = true; e.broadcast = true; Y._frontrunPaid = BigInt(cast("balance", bob)) - before; throw e;
};
const fr = await Y.execute([{ to: bob, value: 11n, data: new Uint8Array(0) }]);
Y.sendTx = realSendB;
ok(fr.byOther === true && Y._frontrunPaid === 11n, "a front-run copy is reported as done, not as failed");

console.log("a send that never confirmed blocks the next one until it is cancelled");
let leaked = null;
const realSendY = Y.sendTx.bind(Y);
Y.sendTx = async (to, data, value, gas, onHash) => { if (to === Y.account) { leaked = data; const e = new Error("withheld by the RPC"); e.broadcast = true; e.pending = true; e.hash = "0x01"; throw e; } return realSendY(to, data, value, gas, onHash); };
await throws(Y.execute([{ to: bob, value: 3n * 10n ** 15n, data: new Uint8Array(0) }]), /may still go through until/, "first send was signed but never confirmed");
Y.sendTx = realSendY;
await throws(Y.execute([{ to: bob, value: 3n * 10n ** 15n, data: new Uint8Array(0) }]), /cancel it first/, "a second send is refused while the first may still land");
const bobBefore = BigInt(cast("balance", bob));
const canc = await Y.cancelPending();
ok(canc.hash && !(await Y.store.get(Y.key)).pending, "cancel landed and cleared the pending transfer");
let replayed = true;
try { cast("send", Y.account, "0x" + Buffer.from(leaked).toString("hex"), "--private-key", ANVIL0); } catch { replayed = false; }
ok(!replayed && BigInt(cast("balance", bob)) === bobBefore, "the leaked earlier transfer can no longer go through");
await Y.execute([{ to: bob, value: 1n, data: new Uint8Array(0) }]);
ok(BigInt(cast("balance", bob)) === bobBefore + 1n, "sending works again after the cancel");

console.log("second network source disagrees");
const Z = new EvmChain({ chain: CHAIN, store: new MemoryStore(), macKey, vaultId: "vaultA", master: master.slice(), compute: localCompute, checkUrl: process.argv[3] || "http://127.0.0.1:8550" });
await Z.loadIdentity(null);
await throws(Z.takeover(null), /disagree/, "takeover refused when the second source sees a different account");
await throws(Z.token(token), /disagree/, "token refused when the second source disagrees about decimals");

console.log("identity is bound to the factory");
const idTree = E.deriveIdentityTree(master);
const otherFactoryId = E.identitySeeds(master, "0x00000000000000000000000000000000000fac70");
ok(Buffer.compare(Buffer.from(otherFactoryId.pubSeed), Buffer.from(idTree.pubSeed)) !== 0, "another factory version gets a different identity tree");
await throws(Promise.resolve().then(() => E.bootstrapCall(master, CHAIN.chainId, "0x00000000000000000000000000000000000b0b5b", idTree)), /not this identity's account/, "a bootstrap for a foreign account is refused before signing");

console.log("wrong network");
const W = new EvmChain({ chain: { ...CHAIN, chainId: 84532, name: "Base Sepolia" }, store: storeA, macKey, vaultId: "vaultA", master: master.slice(), compute: localCompute, rpcUrl: RPC });
await W.loadIdentity(null);
await throws(W.execute([]), /not Base Sepolia/, "RPC on another chain is refused before signing");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
