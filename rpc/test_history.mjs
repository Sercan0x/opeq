const store = new Map();
globalThis.caches = { default: { match: async (r) => { const v = store.get(r.url); return v ? v.clone() : undefined; }, put: async (r, res) => { store.set(r.url, res.clone()); } } };
const worker = (await import(new URL("./worker.js", import.meta.url).href)).default;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };

const DAY = 86400000, T0 = Date.UTC(2026, 10, 20);
const chart = (n, start) => ({ prices: Array.from({ length: n }, (_, i) => [T0 + i * DAY + 3600000, start + i]), market_caps: [], total_volumes: [] });
const MINT = "So11111111111111111111111111111111111111112";
const UNKNOWN = "Ga1NkoBqTqAKdHqbx5kSj6U4SmygzWAoYkJ1bbs1pump";
const env = { COINGECKO_KEY: "demo:CGSECRET" };
let calls = [], down = false;
globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  calls.push({ url, key: init.headers && init.headers["x-cg-demo-api-key"] });
  if (down) return new Response("busy", { status: 503 });
  if (url.startsWith("https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=30&interval=daily")) return new Response(JSON.stringify(chart(40, 100)), { status: 200 });
  if (url.startsWith("https://api.coingecko.com/api/v3/coins/ethereum/market_chart")) return new Response(JSON.stringify({ prices: [[T0, 5], [T0 + 1000, 6], [T0 + DAY, "7"], [T0 + 2 * DAY, -1], [T0 + 3 * DAY, null], ["x", 9]] }), { status: 200 });
  if (url.startsWith(`https://api.coingecko.com/api/v3/coins/solana/contract/${MINT}/market_chart`)) return new Response(JSON.stringify(chart(31, 200)), { status: 200 });
  if (url.startsWith(`https://api.coingecko.com/api/v3/coins/solana/contract/${UNKNOWN}/market_chart`)) return new Response("{}", { status: 404 });
  return new Response("not found", { status: 404 });
};

const post = (body, origin = "https://opeq.io", ip = "203.0.113.9") => worker.fetch(new Request("https://rpc.opeq.io/history", { method: "POST", headers: { "content-type": "application/json", origin, "cf-connecting-ip": ip }, body: JSON.stringify(body) }), env);

let r, j;
r = await post({ coins: ["bitcoin"] }, "https://evil.example");
ok(r.status === 403, "an unknown site cannot read price history");
r = await post({ coins: ["dogecoin"] });
ok(r.status === 400, "coin ids outside the list are refused");
r = await post({ sol: Array(9).fill(MINT) });
ok(r.status === 400, "more than eight Solana mints are refused");
r = await post({ sol: ["not a mint"] });
ok(r.status === 400, "a malformed mint is refused");
r = await post({ coins: ["bitcoin"], extra: 1 });
ok(r.status === 400, "unknown fields are refused");

const RANDOM = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";
calls = [];
r = await post({ sol: [RANDOM] }, "https://opeq.io", "203.0.113.20");
j = await r.json();
ok(r.status === 200 && j.sol[RANDOM] === null && calls.length === 0, "a mint without a fresh price is never sent to CoinGecko");
ok(j.missing.sol.includes(RANDOM), "a skipped mint is listed as missing, not as a token without history");
const seed = (m) => caches.default.put(new Request(`https://rpc.opeq.io/cache/px/seen/${m}`), new Response("1"));
await seed(MINT); await seed(UNKNOWN);
calls = [];
r = await post({ coins: ["bitcoin", "ethereum"], sol: [MINT, UNKNOWN] });
j = await r.json();
ok(r.status === 200, "a valid request answers");
ok(Array.isArray(j.coins.bitcoin) && j.coins.bitcoin.length === 31, "a long series is cut to the last 31 days");
ok(j.coins.bitcoin.every(([t]) => t % DAY === 0), "points are moved to the start of their day");
ok(j.coins.bitcoin[30][1] === 139, "the newest point is kept");
ok(JSON.stringify(j.coins.ethereum) === JSON.stringify([[T0, 6], [T0 + DAY, 7]]), "bad points are dropped and the last price of a day wins");
ok(j.sol[MINT].length === 31 && j.sol[MINT][0][1] === 200, "Solana tokens are read by contract address");
ok(j.sol[UNKNOWN] === null && !j.missing.sol.includes(UNKNOWN), "a token CoinGecko does not know has no history and is not missing");
ok(calls.every((c) => c.key === "CGSECRET") && !JSON.stringify(j).includes("CGSECRET"), "the key is sent to CoinGecko and never to the client");

calls = [];
r = await post({ coins: ["bitcoin"], sol: [MINT, UNKNOWN] }, "https://opeq.io", "203.0.113.10");
j = await r.json();
ok(calls.length === 0 && j.coins.bitcoin.length === 31 && j.sol[UNKNOWN] === null, "answers come from the cache, unknown tokens included");

down = true;
r = await post({ coins: ["tether"] }, "https://opeq.io", "203.0.113.11");
j = await r.json();
ok(r.status === 200 && j.coins.tether === null && j.missing.coins.includes("tether"), "a CoinGecko outage gives no history and says it is missing");
down = false;
calls = [];
r = await post({ coins: ["tether"] }, "https://opeq.io", "203.0.113.12");
ok(calls.length === 1, "an outage is not cached");

const many = ["4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6A", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6B", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6C", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6D", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6E", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6F", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6G", "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6H"];
for (const m of many) await seed(m);
const many2 = many.map((m) => m.slice(0, -1) + "J"), many3 = many.map((m) => m.slice(0, -1) + "K"), many4 = many.map((m) => m.slice(0, -1) + "L");
for (const m of [...many2, ...many3, ...many4]) await seed(m);
calls = [];
for (const [i, list] of [many, many2, many3, many4].entries()) await post({ sol: list }, "https://opeq.io", `192.0.2.${i + 1}`);
ok(calls.length > 0 && calls.length <= 10, "history never spends more than its own share of the CoinGecko budget");

globalThis.fetch = ((orig) => async (u, init) => { if (String(u).includes("/simple/price") || String(u).startsWith("https://lite-api.jup.ag/")) { const mint = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"; return new Response(JSON.stringify(String(u).startsWith("https://lite-api") ? { [mint]: { usdPrice: 0.5, price: 0.5, liquidity: 5000000 } } : {}), { status: 200 }); } return orig(u, init); })(globalThis.fetch);
const pr = await worker.fetch(new Request("https://rpc.opeq.io/prices", { method: "POST", headers: { "content-type": "application/json", origin: "https://opeq.io", "cf-connecting-ip": "203.0.113.40" }, body: JSON.stringify({ sol: ["JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"] }) }), env);
ok(pr.status === 200 && !!(await caches.default.match(new Request("https://rpc.opeq.io/cache/px/seen/JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"))), "a priced mint is remembered for history for hours, not seconds");

let limited = 0;
for (let i = 0; i < 12; i++) { const x = await post({ coins: ["bitcoin"] }, "https://opeq.io", "198.51.100.7"); if (x.status === 429) limited++; }
ok(limited > 0, "one address cannot ask for history without limit");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
