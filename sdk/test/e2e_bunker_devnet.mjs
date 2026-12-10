import { readFileSync } from "node:fs";
import { Vault, MemoryStore, NETWORKS, b58encode, b58decode, hex } from "../index.js";
import { Engine } from "../src/lib/engine.js";
import { localCompute } from "../src/lib/compute.js";
import { Rpc, SYSTEM, compact, concat, u32, u64 } from "../src/lib/solana.js";
import { sha256 } from "../src/lib/sha256.js";

const RPC = process.env.OPEQ_DEVNET_RPC || "https://api.devnet.solana.com";
const funderFile = process.argv[2];
if (!funderFile) { console.log("usage: node test/e2e_bunker_devnet.mjs <funded devnet keypair json>"); process.exit(2); }
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.log("FAIL", n); } };

const STAKE = b58decode("Stake11111111111111111111111111111111111111");
const RENT = b58decode("SysvarRent111111111111111111111111111111111");
const CLOCK = b58decode("SysvarC1ock11111111111111111111111111111111");
const HISTORY = b58decode("SysvarStakeHistory1111111111111111111111111");
const enc = new TextEncoder();
const i64 = (n) => u64(BigInt.asUintN(64, BigInt(n)));
const withSeed = (base, seed, owner) => sha256(base, enc.encode(seed), owner);
const raw = (program, keys, data) => [program, keys, data];
const asIx = ([program, keys, data]) => ({ programId: b58encode(program), keys: keys.map(([k, s, w]) => ({ pubkey: b58encode(k), isSigner: s, isWritable: w })), data: hex(data) });

const createWithSeed = (from, stake, seed, lamports) => { const s = enc.encode(seed); return raw(SYSTEM, [[from, true, true], [stake, false, true], [from, true, false]], concat(u32(3), from, u64(s.length), s, u64(lamports), u64(200), STAKE)); };
const initialize = (stake, auth, lockEpoch, custodian) => raw(STAKE, [[stake, false, true], [RENT, false, false]], concat(u32(0), auth, auth, i64(0), u64(lockEpoch), custodian));
const withdraw = (stake, to, auth, lamports) => raw(STAKE, [[stake, false, true], [to, false, true], [CLOCK, false, false], [HISTORY, false, false], [auth, true, false]], concat(u32(4), u64(lamports)));
const authorizeWithdrawer = (stake, auth, next) => raw(STAKE, [[stake, false, true], [CLOCK, false, false], [auth, true, false]], concat(u32(1), next, u32(1)));
const liftLockup = (stake, custodian) => raw(STAKE, [[stake, false, true], [custodian, true, false]], concat(u32(6), Uint8Array.of(0), Uint8Array.of(1), u64(0), Uint8Array.of(0)));

async function keyFrom(seed32) {
  const pkcs8 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...seed32]);
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", key);
  const pub = Uint8Array.from(Buffer.from(jwk.x, "base64url"));
  return { key: () => pub, async sign(tx) { const message = tx.slice(1 + 64); return concat(new Uint8Array(compact(1)), new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, message)), message); } };
}

const rpc = new Rpc(RPC);
const funderKey = JSON.parse(readFileSync(funderFile, "utf8"));
const funder = new Engine({ rpc, program: NETWORKS.devnet.program, store: new MemoryStore(), compute: localCompute, payer: await keyFrom(Uint8Array.from(funderKey.slice(0, 32))) });
funder.genesis = NETWORKS.devnet.genesis;
const send = async (engine, ix) => engine.submit(ix, (await rpc.slot()) + 150, 20000, [], 0);
const fund = (to, lamports) => send(funder, raw(SYSTEM, [[funder.payer.key(), true, true], [b58decode(to), false, true]], concat(u32(2), u64(lamports))));
const refused = async (f) => { try { await f(); return ""; } catch (e) { return e.message || String(e); } };

try {
  const cold = new Engine({ rpc, program: NETWORKS.devnet.program, store: new MemoryStore(), compute: localCompute, payer: await keyFrom(crypto.getRandomValues(new Uint8Array(32))) });
  cold.genesis = NETWORKS.devnet.genesis;
  const coldKey = cold.payer.key();
  console.log("     cold key (normal Ed25519 withdraw key)", b58encode(coldKey));
  await fund(b58encode(coldKey), 80_000_000);

  const vault = new Vault({ rpcUrl: RPC, network: "devnet", store: new MemoryStore() });
  const { id } = await vault.create("devnet bunker test password");
  const acct = await vault.open(id, "devnet bunker test password");
  await fund(await acct.feeKey(), 30_000_000);
  await acct.activate();
  await fund(acct.address, 10_000_000);
  const opeq = b58decode(acct.address);
  console.log("     OPEQ account (quantum-resistant custodian)", acct.address);

  const epoch = (await rpc.call("getEpochInfo", [])).epoch;
  const seed = `bunker-${Date.now()}`;
  const stake = withSeed(coldKey, seed, STAKE);
  await send(cold, createWithSeed(coldKey, stake, seed, 50_000_000));
  await send(cold, initialize(stake, coldKey, epoch + 1000, opeq));
  const info = await rpc.call("getAccountInfo", [b58encode(stake), { encoding: "jsonParsed", commitment: "confirmed" }]);
  const meta = info.value.data.parsed.info.meta;
  ok(meta.authorized.withdrawer === b58encode(coldKey) && meta.lockup.custodian === acct.address && meta.lockup.epoch === epoch + 1000, "a stake account with a normal withdraw key and the OPEQ account as lockup custodian");

  let e1 = await refused(() => send(cold, withdraw(stake, coldKey, coldKey, 50_000_000)));
  ok(/0x1\b|custom program error: 0x1|LockupInForce/i.test(e1), `the normal withdraw key alone cannot take the SOL out while the lockup holds (${e1.slice(0, 90)})`);
  const thief = crypto.getRandomValues(new Uint8Array(32));
  let e2 = await refused(() => send(cold, authorizeWithdrawer(stake, coldKey, thief)));
  ok(e2.length > 0, `the normal key alone cannot hand the withdraw right to another key while the lockup holds (${e2.slice(0, 90)})`);

  const sig = await acct.execute([asIx(liftLockup(stake, opeq))]);
  console.log("     OPEQ lifts the lockup", sig);
  const after = await rpc.call("getAccountInfo", [b58encode(stake), { encoding: "jsonParsed", commitment: "confirmed" }]);
  ok(after.value.data.parsed.info.meta.lockup.epoch === 0, "a quantum-signed transaction from the OPEQ account lifted the lockup");
  const before = await rpc.balance(coldKey);
  await send(cold, withdraw(stake, coldKey, coldKey, 50_000_000));
  ok((await rpc.balance(coldKey)) > before + 49_000_000, "after that, the normal withdraw key took the SOL out");
  acct.close();
} catch (e) {
  fail++;
  console.log("FAIL", e.message);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
