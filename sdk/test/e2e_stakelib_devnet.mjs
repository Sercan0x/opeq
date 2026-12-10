import { readFileSync } from "node:fs";
import { Vault, MemoryStore, NETWORKS, b58encode, b58decode, hex } from "../index.js";
import { Engine } from "../src/lib/engine.js";
import { localCompute } from "../src/lib/compute.js";
import { Rpc, SYSTEM, compact, concat, u32, u64 } from "../src/lib/solana.js";
import * as K from "../src/lib/stake.js";

const RPC = process.env.OPEQ_DEVNET_RPC || "https://api.devnet.solana.com";
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.log("FAIL", n); } };
const asIx = ([program, keys, data]) => ({ programId: b58encode(program), keys: keys.map(([k, s, w]) => ({ pubkey: b58encode(k), isSigner: s, isWritable: w })), data: hex(data) });
async function keyFrom(seed32) {
  const pkcs8 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20, ...seed32]);
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  const pub = Uint8Array.from(Buffer.from((await crypto.subtle.exportKey("jwk", key)).x, "base64url"));
  return { key: () => pub, async sign(tx) { const m = tx.slice(65); return concat(new Uint8Array(compact(1)), new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, m)), m); } };
}
const rpc = new Rpc(RPC);
const fk = JSON.parse(readFileSync(process.argv[2], "utf8"));
const funder = new Engine({ rpc, program: NETWORKS.devnet.program, store: new MemoryStore(), compute: localCompute, payer: await keyFrom(Uint8Array.from(fk.slice(0, 32))) });
funder.genesis = NETWORKS.devnet.genesis;
const fund = async (to, l) => funder.submit([SYSTEM, [[funder.payer.key(), true, true], [b58decode(to), false, true]], concat(u32(2), u64(l))], (await rpc.slot()) + 150, 2000, [], 0);
try {
  const vault = new Vault({ rpcUrl: RPC, network: "devnet", store: new MemoryStore() });
  const { id } = await vault.create("stake lib test password");
  const acct = await vault.open(id, "stake lib test password");
  await fund(await acct.feeKey(), 30_000_000); await acct.activate(); await fund(acct.address, 20_000_000);
  const me = b58decode(acct.address);
  const cold = (await keyFrom(crypto.getRandomValues(new Uint8Array(32)))).key();
  const rent = BigInt(await rpc.call("getMinimumBalanceForRentExemption", [K.SPACE]));
  const a0 = K.addressFor(me, K.seedFor(0)), a1 = K.addressFor(me, K.seedFor(1));
  await acct.execute([asIx(K.createIx(me, a0, K.seedFor(0), rent + 3_000_000n)), asIx(K.initializeIx(a0, { staker: me, withdrawer: me }))]);
  await acct.execute([asIx(K.createIx(me, a1, K.seedFor(1), rent + 2_000_000n)), asIx(K.initializeIx(a1, { staker: me, withdrawer: cold, custodian: me, lockEpoch: K.BUNKER_EPOCH }))]);
  const { list, next } = await K.listMine(rpc, me);
  const epoch = (await rpc.call("getEpochInfo", [])).epoch;
  ok(list.length === 2 && next === 2, "listMine finds both stake accounts by their seeds");
  const v0 = K.view(list[0].address, list[0].lamports, list[0].state, epoch, me), v1 = K.view(list[1].address, list[1].lamports, list[1].state, epoch, me);
  ok(v0.mine.withdrawer && !v0.locked && v0.phase === "inactive", "a normal stake parses as ours to withdraw");
  ok(v1.bunker && v1.locked && v1.withdrawer === b58encode(cold), "a bunker stake parses as locked, cold withdraw key, this wallet as custodian");
  await acct.execute([asIx(K.withdrawIx(a0, me, me, list[0].lamports))]);
  await acct.execute([asIx(K.liftLockupIx(a1, me))]);
  const again = await K.listMine(rpc, me);
  const w1 = again.list.find((x) => x.n === 1);
  ok(!again.list.find((x) => x.n === 0) && w1 && !K.locked(w1.state, epoch), "withdraw closed the normal stake and the lift removed the bunker lock");
  const vals = await K.validators(rpc, 5);
  ok(vals.length > 0 && vals.every((v) => v.commission <= 10), "validators lists current validators with a fee of 10% or less");
  acct.close();
} catch (e) { fail++; console.log("FAIL", e.message); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
