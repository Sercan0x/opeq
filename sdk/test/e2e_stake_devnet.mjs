import { readFileSync } from "node:fs";
import { Vault, MemoryStore, NETWORKS, b58encode, b58decode, hex } from "../index.js";
import { Engine } from "../src/lib/engine.js";
import { localCompute } from "../src/lib/compute.js";
import { Rpc, SYSTEM, compact, concat, u32, u64 } from "../src/lib/solana.js";
import { sha256 } from "../src/lib/sha256.js";

const RPC = process.env.OPEQ_DEVNET_RPC || "https://api.devnet.solana.com";
const funderFile = process.argv[2];
if (!funderFile) { console.log("usage: node test/e2e_stake_devnet.mjs <funded devnet keypair json>"); process.exit(2); }
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.log("FAIL", n); } };

const STAKE = b58decode("Stake11111111111111111111111111111111111111");
const RENT = b58decode("SysvarRent111111111111111111111111111111111");
const CLOCK = b58decode("SysvarC1ock11111111111111111111111111111111");
const HISTORY = b58decode("SysvarStakeHistory1111111111111111111111111");
const CONFIG = b58decode("StakeConfig11111111111111111111111111111111");
const enc = new TextEncoder();
const i64 = (n) => u64(BigInt.asUintN(64, BigInt(n)));
const withSeed = (base, seed, owner) => sha256(base, enc.encode(seed), owner);
const ix = (program, keys, data) => ({ programId: b58encode(program), keys: keys.map(([k, s, w]) => ({ pubkey: b58encode(k), isSigner: s, isWritable: w })), data: hex(data) });

function createWithSeed(wallet, stake, seed, lamports) {
  const s = enc.encode(seed);
  return ix(SYSTEM, [[wallet, true, true], [stake, false, true], [wallet, true, false]], concat(u32(3), wallet, u64(s.length), s, u64(lamports), u64(200), STAKE));
}
const initialize = (stake, wallet) => ix(STAKE, [[stake, false, true], [RENT, false, false]], concat(u32(0), wallet, wallet, i64(0), u64(0), new Uint8Array(32)));
const delegate = (stake, vote, wallet) => ix(STAKE, [[stake, false, true], [vote, false, false], [CLOCK, false, false], [HISTORY, false, false], [CONFIG, false, false], [wallet, true, false]], u32(2));
const deactivate = (stake, wallet) => ix(STAKE, [[stake, false, true], [CLOCK, false, false], [wallet, true, false]], u32(5));
const withdraw = (stake, to, wallet, lamports) => ix(STAKE, [[stake, false, true], [to, false, true], [CLOCK, false, false], [HISTORY, false, false], [wallet, true, false]], concat(u32(4), u64(lamports)));

async function signer(file) {
  const k = JSON.parse(readFileSync(file, "utf8"));
  const pkcs8 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...k.slice(0, 32)]);
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
  pkcs8.fill(0);
  const pub = Uint8Array.from(k.slice(32));
  return { key: () => pub, async sign(tx) { const message = tx.slice(1 + 64); return concat(new Uint8Array(compact(1)), new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, message)), message); } };
}

const rpc = new Rpc(RPC);
const funder = new Engine({ rpc, program: NETWORKS.devnet.program, store: new MemoryStore(), compute: localCompute, payer: await signer(funderFile) });
funder.genesis = NETWORKS.devnet.genesis;
const fund = async (to, lamports) => funder.submit([SYSTEM, [[funder.payer.key(), true, true], [b58decode(to), false, true]], concat(u32(2), u64(lamports))], (await rpc.slot()) + 150, 2000, [], 0);

async function stakeInfo(addr) {
  const r = await rpc.call("getAccountInfo", [b58encode(addr), { encoding: "jsonParsed", commitment: "confirmed" }]);
  return r && r.value ? r.value : null;
}

try {
  const vault = new Vault({ rpcUrl: RPC, network: "devnet", store: new MemoryStore() });
  const { id } = await vault.create("devnet stake test password");
  const acct = await vault.open(id, "devnet stake test password");
  const fee = await acct.feeKey();
  console.log("     wallet", acct.address);
  await fund(fee, 30_000_000);
  await acct.activate();
  ok((await acct.status()).state === "active", "the OPEQ account is active on devnet");
  await fund(acct.address, 1_200_000_000);
  const wallet = b58decode(acct.address);

  const votes = await rpc.call("getVoteAccounts", [{ commitment: "confirmed" }]);
  const vote = votes.current.sort((a, b) => b.activatedStake - a.activatedStake)[0].votePubkey;
  console.log("     validator vote account", vote);

  const seed = `opeq-stake-${Date.now()}`;
  const stake = withSeed(wallet, seed, STAKE);
  const s0 = await acct.execute([createWithSeed(wallet, stake, seed, 1_010_000_000), initialize(stake, wallet)]);
  console.log("     create", s0);
  const s1 = await acct.execute([delegate(stake, b58decode(vote), wallet)]);
  console.log("     delegate", s1);
  let info = await stakeInfo(stake);
  const p = info && info.data.parsed;
  ok(info && info.owner === b58encode(STAKE) && p.type === "delegated", "quantum-signed transactions created a stake account and delegated it");
  ok(p.info.meta.authorized.staker === acct.address && p.info.meta.authorized.withdrawer === acct.address, "both the stake and the withdraw authority are the OPEQ account");
  ok(p.info.stake.delegation.voter === vote, "the stake is delegated to the chosen validator");

  const s2 = await acct.execute([deactivate(stake, wallet)]);
  console.log("     deactivate", s2);
  info = await stakeInfo(stake);
  ok(info.data.parsed.info.stake.delegation.deactivationEpoch !== "18446744073709551615", "a quantum-signed deactivate started the unstake");

  const seed2 = `opeq-stake-w-${Date.now()}`;
  const stake2 = withSeed(wallet, seed2, STAKE);
  await acct.execute([createWithSeed(wallet, stake2, seed2, 50_000_000), initialize(stake2, wallet)]);
  const before = await rpc.balance(wallet);
  const s3 = await acct.execute([withdraw(stake2, wallet, wallet, 50_000_000)]);
  console.log("     withdraw", s3);
  const after = await rpc.balance(wallet);
  ok(after - before === 50_000_000 && !(await stakeInfo(stake2)), "a quantum-signed withdraw took all SOL out of an inactive stake account and closed it");
  console.log("     stake account to withdraw after cooldown:", b58encode(stake), "seed", seed);
  acct.close();
} catch (e) {
  fail++;
  console.log("FAIL", e.message);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
