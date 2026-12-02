import { readFileSync } from "node:fs";
import { Vault, MemoryStore, EvmAgentKey, payX402Evm, pullForAgent } from "../sdk/index.js";
import { EvmRpc } from "../web/lib/evmwallet.js";
import { feeKeyFromMaster, addressOf } from "../web/lib/secp256k1.js";
import { signTx1559, hexToBytes } from "../web/lib/evmtx.js";
import { keccak256 } from "../web/lib/keccak.js";
import { readAllowance, readBalance } from "../web/lib/agentevm.js";

const CHAIN = 84532, RPC = "https://sepolia.base.org", CHECK = "https://base-sepolia-rpc.publicnode.com";
const USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const DECA_WALLET = "0x7fb30ed8d7a7b45ee7b98903d94d87d1b9c3dad2";
const URL_SCORE = "https://app.decalabs.ai/api/agent/score?sandbox=1";
const IDEA = { idea: { name: "OPEQ", pitch: "A crypto wallet for people who want their savings to stay safe after quantum computers arrive, with spending limits for the AI agents that pay on their behalf." } };

const rpc = new EvmRpc(RPC);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enc = new TextEncoder();
const sel = (s) => keccak256(enc.encode(s)).slice(0, 4);
const word = (v) => { const b = new Uint8Array(32); let x = BigInt(v); for (let i = 31; i >= 0; i--) { b[i] = Number(x & 255n); x >>= 8n; } return b; };
const aw = (a) => { const b = new Uint8Array(32); b.set(hexToBytes(a), 12); return b; };
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const usd = (v) => (Number(v) / 1e6).toFixed(2) + " USDC";
const step = (t) => console.log("\n> " + t);

const master = hexToBytes("0x" + readFileSync(process.argv[2], "utf8").trim().replace(/^0x/, ""));
const fpriv = feeKeyFromMaster(master);
master.fill(0);
const funder = addressOf(fpriv);
async function fsend(to, data, value = 0n, gas = 200000n) {
  const nonce = Number(await rpc.call("eth_getTransactionCount", [funder, "pending"]));
  const base = BigInt((await rpc.call("eth_getBlockByNumber", ["latest", false])).baseFeePerGas);
  const tx = signTx1559({ chainId: CHAIN, nonce, maxPriorityFeePerGas: 1000000n, maxFeePerGas: base * 2n + 1000000n, gas, to, value, data }, fpriv);
  const h = await rpc.call("eth_sendRawTransaction", [tx.raw]);
  for (let i = 0; i < 90; i++) { const r = await rpc.call("eth_getTransactionReceipt", [h]); if (r) { if (r.status !== "0x1") throw new Error("funder tx failed " + h); return r; } await sleep(1500); }
  throw new Error("funder tx not confirmed " + h);
}
if ((await readBalance(rpc, USDC, funder)) < 3_000_000n) { console.log("funder", funder, "needs at least 3 test USDC from faucet.circle.com (Base Sepolia)"); process.exit(2); }

step("Creating an OPEQ account on Base Sepolia");
const vault = new Vault({ rpcUrl: "https://api.devnet.solana.com", network: "devnet", store: new MemoryStore() });
const { id } = await vault.create("deca demo");
const acct = await vault.open(id, "deca demo");
const base = await acct.evm(CHAIN, { rpcUrl: RPC, checkUrl: CHECK });
await fsend(base.feeAddress, new Uint8Array(0), 6n * 10n ** 15n, 21000n);
await base.setup();
await fsend(USDC, cat(sel("transfer(address,uint256)"), aw(base.address), word(3_000_000n)));
console.log("  OPEQ account", base.address, "holds", usd(await readBalance(rpc, USDC, base.address)));

step("The owner gives an AI agent a 2 USDC limit (one quantum-resistant signature)");
const agent = EvmAgentKey.generate();
await base.allowAgent(agent.address, USDC, 2_000_000n);
console.log("  agent", agent.address, "limit", usd(await readAllowance(rpc, USDC, base.address, agent.address)));

step("The agent asks DECA to score an idea, with no payment");
const ask = await fetch(URL_SCORE, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(IDEA) });
const reqHeader = ask.headers.get("payment-required");
let pr = reqHeader ? JSON.parse(Buffer.from(reqHeader, "base64").toString("utf8")) : null;
if (!pr) pr = await ask.json().catch(() => null);
console.log("  DECA answers", ask.status, ask.statusText);
const req = pr && pr.accepts && pr.accepts.find((r) => r.network === `eip155:${CHAIN}` && r.asset.toLowerCase() === USDC);
if (!req) { console.log("  no Base Sepolia USDC option:", JSON.stringify(pr).slice(0, 600)); process.exit(1); }
if (req.payTo.toLowerCase() !== DECA_WALLET) { console.log("  payTo is not DECA's published wallet, refusing:", req.payTo); process.exit(1); }
if (req.scheme !== "exact" || !/^[0-9]{1,30}$/.test(String(req.amount)) || BigInt(req.amount) < 1n || BigInt(req.amount) > 1_000_000n) { console.log("  the price is not the 1 USDC DECA publishes, refusing:", req.amount); process.exit(1); }
console.log("  price", usd(req.amount), "to", req.payTo, "(decalabs.base.eth)");

step("The agent takes what it needs under its limit and pays over x402");
await fsend(agent.address, new Uint8Array(0), 10n ** 15n, 21000n);
await pullForAgent({ rpcUrl: RPC, chainId: CHAIN, agent, token: USDC, owner: base.address, amount: BigInt(req.amount) });
const p = await payX402Evm({ rpcUrl: RPC, chainId: CHAIN, requirements: req, agent, asset: USDC, maxAmount: 2_000_000n, resource: pr.resource });
const paid = await fetch(URL_SCORE, { method: "POST", headers: { "content-type": "application/json", "PAYMENT-SIGNATURE": p.header }, body: JSON.stringify(IDEA) });
const out = await paid.text();
console.log("  DECA answers", paid.status, paid.statusText);
console.log("  " + out.slice(0, 1500));

step("Result");
console.log("  limit left for the agent", usd(await readAllowance(rpc, USDC, base.address, agent.address)));
console.log("  OPEQ account balance", usd(await readBalance(rpc, USDC, base.address)));
await base.revokeAgent(agent.address, USDC);
console.log("  limit removed:", usd(await readAllowance(rpc, USDC, base.address, agent.address)));
acct.close();
