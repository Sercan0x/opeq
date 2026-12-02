import { EvmAgentKey, pullForAgent, payX402Evm } from "@opeqlabs/sdk";

const [, , url, owner, token, payTo, maxAmount] = process.argv;
const chainId = Number(process.env.OPEQ_CHAIN || 8453);
const rpcUrl = process.env.OPEQ_EVM_RPC;
const secret = process.env.OPEQ_AGENT_SECRET;
if (!url || !owner || !token || !payTo || !maxAmount || !rpcUrl || !secret) {
  console.log("usage: OPEQ_EVM_RPC=... OPEQ_AGENT_SECRET=<agent key hex> node agent-x402.mjs <url> <OPEQ account> <token> <expected payTo> <max base units>");
  console.log("the OPEQ account must first allow this agent a limit with allowAgent, and the agent needs a little ETH for gas");
  process.exit(2);
}
const agent = EvmAgentKey.fromSecret(secret);
const body = process.env.OPEQ_BODY || "{}";
const post = (headers) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

const ask = await post({});
if (ask.status !== 402) { console.log(ask.status, await ask.text()); process.exit(0); }
const raw = ask.headers.get("payment-required");
const pr = raw ? JSON.parse(Buffer.from(raw, "base64").toString("utf8")) : await ask.json();
const req = pr.accepts.find((r) => r.network === `eip155:${chainId}` && r.asset.toLowerCase() === token.toLowerCase());
if (!req) throw new Error("the service does not take this token on this chain");
if (req.payTo.toLowerCase() !== payTo.toLowerCase()) throw new Error(`the service asks to pay ${req.payTo}, not the address you expect`);

await pullForAgent({ rpcUrl, chainId, agent, token, owner, amount: BigInt(req.amount) });
const p = await payX402Evm({ rpcUrl, chainId, requirements: req, agent, asset: token, maxAmount: BigInt(maxAmount), resource: pr.resource });
const paid = await post({ "PAYMENT-SIGNATURE": p.header });
console.log(paid.status, await paid.text());
