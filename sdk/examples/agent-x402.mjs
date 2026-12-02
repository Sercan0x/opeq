import { EvmAgentKey, payX402Evm } from "@opeqlabs/sdk";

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
const req = (Array.isArray(pr.accepts) ? pr.accepts : []).find((r) => r && r.network === `eip155:${chainId}` && typeof r.asset === "string" && r.asset.toLowerCase() === token.toLowerCase());
if (!req) throw new Error("the service does not take this token on this chain");
const p = await payX402Evm({ rpcUrl, chainId, requirements: req, agent, asset: token, maxAmount: BigInt(maxAmount), payTo, pullFrom: owner, resource: pr.resource, onHash: (h) => console.log("pull", h) });
const paid = await post({ "PAYMENT-SIGNATURE": p.header });
console.log(paid.status, await paid.text());
