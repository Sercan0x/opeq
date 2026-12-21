import * as PF from "../lib/portfolio.js";

let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL", m); } };
const DAY = PF.DAY, NOW = Date.UTC(2026, 11, 21, 15), TODAY = Date.UTC(2026, 11, 21);
const MINT = "So11111111111111111111111111111111111111112";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const ramp = (n, a, b) => Array.from({ length: n }, (_, i) => [TODAY - (n - 1 - i) * DAY, a + ((b - a) * i) / (n - 1)]);

ok(PF.histKey({ usd: 5, coin: "bitcoin" }) === "coin:bitcoin", "coins are keyed by id");
ok(PF.histKey({ usd: 5, mint: MINT }) === `sol:${MINT}`, "Solana tokens are keyed by mint");
ok(PF.histKey({ usd: 0, coin: "bitcoin" }) === null && PF.histKey({ usd: null, mint: MINT }) === null, "empty or unpriced holdings need no history");
ok(PF.histKey({ usd: 5, mint: "bad mint" }) === null, "a malformed mint is never asked for");

const many = Array.from({ length: 12 }, (_, i) => ({ usd: i + 1, mint: "1".repeat(31) + String.fromCharCode(65 + i) }));
const w = PF.wanted([...many, { usd: 3, coin: "solana" }, { usd: 4, coin: "solana" }, { usd: 1, coin: "bitcoin" }]);
ok(w.sol.length === PF.HIST_SOL && w.sol.map((m) => m.slice(-1)).join("") === "DEFGHJKL", "only the eight largest Solana tokens are asked for");
ok(JSON.stringify(w.sol) === JSON.stringify([...w.sol].sort()), "the asked mints are sorted, so a price move does not change the request");
ok(JSON.stringify(w.coins) === JSON.stringify(["bitcoin", "solana"]), "coins are asked for once each");

const asked = { coins: ["bitcoin", "ethereum", "solana"], sol: [MINT, BONK] };
const h = PF.parseHistory({ coins: { bitcoin: ramp(31, 100, 130), ethereum: [[TODAY, 5], [TODAY - DAY, 4]], solana: [[TODAY, -1], [TODAY + DAY, 2]], dogecoin: ramp(31, 1, 2) }, sol: { [MINT]: ramp(8, 10, 20), [BONK]: [[TODAY + 5, 1], [TODAY + DAY, 2]] } }, asked);
ok(h.has("coin:bitcoin") && h.get("coin:bitcoin").length === 31, "a clean series is kept");
ok(!h.has("coin:ethereum"), "a series out of order is dropped");
ok(!h.has("coin:solana"), "a series with a negative price is dropped");
ok(!h.has("coin:dogecoin"), "a coin that was not asked for is ignored");
ok(!h.has(`sol:${BONK}`), "a series off the day grid is dropped");
ok(PF.parseHistory({ coins: { bitcoin: ramp(41, 1, 2) } }, { coins: ["bitcoin"], sol: [] }).size === 0, "an oversized series is dropped");
ok(PF.parseHistory(null, asked).size === 0 && PF.parseHistory("x", asked).size === 0, "a broken answer gives no history");

const items = [
  { net: "btc", usd: 1300, coin: "bitcoin" },
  { net: "sol", usd: 200, mint: MINT },
  { net: "sol", usd: 50 },
  { net: "sol", usd: null },
  { net: 8453, usd: 0, coin: "ethereum" },
  { net: 8453, usd: null },
];
const t = PF.totals(items);
ok(t.usd === 1550, "the total adds every priced holding");
ok(t.unpriced === 2, "holdings without a price are counted, not guessed");
ok(t.nets[0].net === "btc" && t.nets[1].net === "sol" && t.nets[1].usd === 250 && t.nets[2].unpriced === 1, "networks are sorted by value with their unpriced count");

const s7 = PF.series(items, h, 7, NOW);
ok(s7.points.length === 8, "seven daily points and the current value");
ok(s7.points[7][1] === 1550 && s7.points[7][0] === NOW, "the last point is the total right now");
ok(s7.points[0][0] === TODAY - 7 * DAY, "the first point is seven days back");
const btc7 = 1300 * (h.get("coin:bitcoin")[23][1] / 130);
const sol7 = 200 * (10 / 20);
ok(Math.abs(s7.points[0][1] - (btc7 + sol7 + 50)) < 1e-9, "past values scale today's holdings by past prices, and tokens before their first price use the first price");
ok(s7.flatUsd === 50, "holdings without history stay at today's value");
ok(Math.abs(s7.change - (1550 - s7.points[0][1]) / s7.points[0][1]) < 1e-12 && s7.change > 0, "the change compares now with the first point");
const s30 = PF.series(items, h, 30, NOW);
ok(s30.points.length === 31 && Math.abs(s30.points[0][1] - (1300 * (100 / 130) + 100 + 50)) < 1e-9, "thirty days work the same way");
ok(PF.series([], h, 7, NOW).change === null, "an empty wallet has no change");

ok(PF.formatChange(0.0321) === "+3.2%" && PF.formatChange(-0.5) === "-50%" && PF.formatChange(0.0001) === "0.0%" && PF.formatChange(null) === "", "changes are shown with a sign");
const p = PF.sparkPath(s7.points, 100, 30);
ok(p.startsWith("M2.0 ") && (p.match(/L/g) || []).length === 7 && !/NaN/.test(p), "the sparkline has one segment per point");
ok(!/NaN/.test(PF.sparkPath([[1, 5], [2, 5]], 100, 30)) && PF.sparkPath([[1, 5], [2, 5]], 100, 30).includes(" 15.0"), "a flat line sits in the middle");

let seen = null;
const got = await PF.fetchHistory("https://rpc.opeq.io", asked, { fetchFn: async (u, init) => { seen = { u, body: JSON.parse(init.body) }; return new Response(JSON.stringify({ coins: { bitcoin: ramp(3, 1, 2) }, sol: {}, missing: { coins: ["ethereum"], sol: [] } }), { status: 200 }); } });
ok(seen.u === "https://rpc.opeq.io/history" && seen.body.sol.length === 2 && got.hist.has("coin:bitcoin"), "history is read from the OPEQ server");
ok(got.missing === true, "a coin the server could not fetch marks the history as partial");
ok(PF.missingOf({ missing: { coins: ["dogecoin"], sol: ["x"] } }, asked) === false && PF.missingOf({}, asked) === false, "missing entries that were not asked for do not count");
let threw = false;
try { await PF.fetchHistory("https://rpc.opeq.io", asked, { fetchFn: async () => new Response(JSON.stringify({ error: { message: "x" } }), { status: 429 }) }); } catch { threw = true; }
ok(threw, "a refused request is an error");
ok((await PF.fetchHistory("https://rpc.opeq.io", { coins: [], sol: [] }, { fetchFn: async () => { throw new Error("no call"); } })).hist.size === 0, "nothing to ask means no request");

console.log(bad ? `${bad} of ${n} FAILED` : `ALL ${n} PASSED`);
process.exit(bad ? 1 : 0);
