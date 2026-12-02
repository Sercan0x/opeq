import { inspect } from "node:util";
import { Vault, MemoryStore, AgentKey, decodeEvmExecute } from "../index.js";
import { compileV0, Rpc, b58encode } from "../src/lib/solana.js";
import * as E from "../src/lib/evmwots.js";
import { x402EvmPayment, EvmAgentKey } from "../src/lib/agentevm.js";
import { x402Payment } from "../src/lib/agent.js";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.log("FAIL", n); } };
const refused = async (fn, re, n) => { try { await fn(); ok(false, n + " (not refused)"); } catch (e) { ok(re.test(e.message), `${n} (${e.message.slice(0, 90)})`); } };

const key = (n) => b58encode(new Uint8Array(32).fill(n));
await refused(() => compileV0(new Uint8Array(32).fill(1), [], new Uint8Array(40)), /32 bytes/, "a message is never compiled with a blockhash that is not 32 bytes");
class LyingRpc extends Rpc { constructor(v) { super("https://127.0.0.1:1"); this.v = v; } async call() { return { value: { blockhash: this.v } }; } }
await refused(() => new LyingRpc(b58encode(new Uint8Array(40).fill(9))).blockhash(), /malformed blockhash/, "an RPC blockhash longer than 32 bytes is refused");
await refused(() => new LyingRpc("1".repeat(5000)).blockhash(), /malformed blockhash/, "an oversized blockhash string is refused before decoding");
ok((await new LyingRpc(key(7)).blockhash()).length === 32, "a normal blockhash still works");

const agent = await AgentKey.generate();
const before = agent.address;
const p = agent.pub; p.fill(7);
ok(agent.address === before && b58encode(agent.pub) === before, "changing the returned public key does not change the agent");
ok(!inspect(agent).includes("#") && JSON.stringify(agent) === JSON.stringify({ address: before }), "an agent key prints only its address");

const solReq = (payTo) => ({ scheme: "exact", network: "solana:" + "5".repeat(32), amount: "1000", asset: key(3), payTo, maxTimeoutSeconds: 60, extra: { feePayer: key(4) } });
const noRpc = { account() { throw new Error("rpc used"); } };
await refused(() => x402Payment({ rpc: noRpc, requirements: solReq(agent.address), agent, owner: key(5), asset: key(3), maxAmount: 5000n }), /agent or the OPEQ account/, "Solana: a service cannot be paid at the agent itself");
await refused(() => x402Payment({ rpc: noRpc, requirements: solReq(key(5)), agent, owner: key(5), asset: key(3), maxAmount: 5000n }), /agent or the OPEQ account/, "Solana: a service cannot be paid at the OPEQ account itself");
await refused(() => x402Payment({ rpc: noRpc, requirements: solReq("1".repeat(40000)), agent, owner: key(5), asset: key(3), maxAmount: 5000n }), /not a Solana address/, "Solana: a giant address string is refused without decoding it");

const ea = EvmAgentKey.generate();
const token = "0x" + "11".repeat(20), owner = "0x" + "22".repeat(20), shop = "0x" + "33".repeat(20);
let sent = 0;
const evmRpc = { async call(m) {
  if (m === "eth_sendRawTransaction") { sent++; return "0x" + "00".repeat(32); }
  if (m === "eth_chainId") return "0x14a34";
  if (m === "eth_call") return "0x" + "00".repeat(32);
  throw new Error("unexpected " + m);
} };
const evmReq = (x = {}) => ({ scheme: "exact", network: "eip155:84532", amount: "1000", asset: token, payTo: shop, maxTimeoutSeconds: 120, extra: { name: "USDC", version: "2" }, ...x });
for (const [n, r] of [["a numeric amount", evmReq({ amount: 1000 })], ["a day-long timeout", evmReq({ maxTimeoutSeconds: 86400 })], ["no signing domain", evmReq({ extra: undefined })], ["Permit2", evmReq({ extra: { name: "USDC", version: "2", assetTransferMethod: "permit2" } })], ["an amount above the cap", evmReq({ amount: "999999" })], ["another receiver", evmReq({ payTo: "0x" + "44".repeat(20) })]]) {
  await refused(() => x402EvmPayment({ rpc: evmRpc, chainId: 84532, requirements: r, agent: ea, asset: token, maxAmount: 5000n, payTo: shop, pullFrom: owner }), /./, `EVM: ${n} is refused before anything is pulled`);
}
ok(sent === 0, "EVM: no pull transaction was sent for any refused request");
await refused(() => x402EvmPayment({ rpc: { async call(m) { if (m === "eth_chainId") return "0x14a34"; if (m === "eth_call") return "0x" + "ab".repeat(32); throw new Error(m); } }, chainId: 84532, requirements: evmReq(), agent: ea, asset: token, maxAmount: 5000n, pullFrom: owner }), /does not match the token contract/, "EVM: a wrong signing name is caught against the token's DOMAIN_SEPARATOR before pulling");
await refused(() => Promise.resolve(new EvmAgentKey(0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n)), /bad agent key/, "EVM: an agent key at or above the curve order is refused");

const rnd = new Uint8Array(E.N), proof = new Uint8Array(E.PROOF_LEN);
const call = (n) => ({ to: "0x" + "55".repeat(20), value: 0n, data: new Uint8Array(n) });
const good = E.encodeExecute([call(10), call(70)], 5, 1000n, 1, rnd, proof);
ok(decodeEvmExecute(good).calls.length === 2, "a normal execute call still decodes");
const alias = good.slice();
const b = alias.subarray(4), callsAt = Number(BigInt("0x" + Buffer.from(b.subarray(0, 32)).toString("hex")));
b.set(b.subarray(callsAt + 32, callsAt + 64), callsAt + 64);
await refused(() => decodeEvmExecute(alias), /exact form/, "two call heads pointing at one body are refused before copying");
await refused(() => decodeEvmExecute(E.encodeExecute([call(1)], E.EXEC_LIMIT, 1000n, 1, rnd, proof)), /./, "an execute leaf at or above the contract's EXEC_LIMIT is refused");
await refused(() => decodeEvmExecute(E.encodeExecute([call(1)], 5, (1n << 64n) + 5n, 1, rnd, proof)), /./, "a deadline that does not fit a uint64 is refused");
const big = E.encodeExecute([call(1 << 20)], 5, 1000n, 1, rnd, proof);
const t0 = performance.now(), rss0 = process.memoryUsage().rss;
const aliasBig = big.slice(); const bb = aliasBig.subarray(4); bb[(Number(BigInt("0x" + Buffer.from(bb.subarray(0, 32)).toString("hex")))) + 31] = 200;
try { decodeEvmExecute(aliasBig); } catch {}
ok(performance.now() - t0 < 500 && process.memoryUsage().rss - rss0 < 200e6, "hostile 1 MB calldata is rejected fast and without blowing up memory");

const store = new MemoryStore();
await refused(() => new Vault({ rpcUrl: "https://127.0.0.1:1", network: "devnet", store }).create(""), /at least 8/, "an empty password is refused");
await refused(() => new Vault({ rpcUrl: "https://127.0.0.1:1", network: "devnet", store }).create("short"), /at least 8/, "a short password is refused");
const v1 = new Vault({ rpcUrl: "https://127.0.0.1:1", network: "devnet", store });
const { id } = await v1.create("first vault password");
const a1 = await v1.open(id, "first vault password");
const json = JSON.stringify(a1), shown = inspect(a1, { depth: 10, showHidden: false });
ok(!json.includes("master") && !shown.includes("master") && !shown.includes("Uint8Array"), "an account never shows its seed in JSON or console output");
const e1 = await a1.evm(31337, { rpcUrl: "https://127.0.0.1:1" });
ok(!JSON.stringify(e1).includes("fee\"") && !inspect(e1, { depth: 10 }).includes("master"), "an EVM account never shows its keys in JSON or console output");
await store.put({ id: `another-vault:evm:31337:${e1.address}`, epoch: 0, next_leaf: 3, used: [] });
await refused(() => a1.evm(31337, { rpcUrl: "https://127.0.0.1:1" }), /another wallet record/, "the same EVM account cannot get a second, separate key counter in one store");
a1.close();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
