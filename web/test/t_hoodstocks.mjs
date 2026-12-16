import * as H from "../lib/hoodstocks.js";

let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL", m); } };

const w = (v) => BigInt(v).toString(16).padStart(64, "0");
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const PROXY = "0x6080604052600a600c565b005b60186014601a565b609d565b565b5f7f000000000000000000000000e10b6f6b275de231345c20d14ab812db62151b006001600160a01b0316635c60da1b6040518163ffffffff1660e01b8152600401602060405180830381865afa1580156076573d5f5f3e3d5ffd5b505050506040513d601f19601f820116820180604052508101906098919060ba565b905090565b365f5f375f5f365f845af43d5f5f3e80801560b6573d5ff35b3d5ffd5b5f6020828403121560c9575f5ffd5b81516001600160a01b038116811460de575f5ffd5b939250505056fea2646970667358221220e296a217a10765339b402e91ead95bcbcf74e678d7c756705f097d88cc2554b064736f6c63430008210033";

const addrs = H.STOCKS.map((s) => s.address);
ok(addrs.every((a) => /^0x[0-9a-f]{40}$/.test(a)) && new Set(addrs).size === addrs.length, "stock addresses are lowercase and unique");
ok(H.STOCKS.every((s) => /^0x[0-9a-f]{40}$/.test(s.feed)) && new Set(H.STOCKS.map((s) => s.feed)).size === H.STOCKS.length, "each stock has its own Chainlink feed");
ok(H.STOCKS.every((s) => /^[A-Z]{2,5}$/.test(s.symbol) && s.name && s.tracks), "every stock has a ticker, a name and what it tracks");
ok(H.stockOf("0x322F0929c4625eD5bAd873c95208D54E1c003b2d").symbol === "TSLA" && H.isStock("0x322f0929c4625ed5bad873c95208d54e1c003b2d"), "checksummed and lowercase addresses both resolve");
ok(H.stockOf("0x0000000000000000000000000000000000000001") === null && H.stockOf(undefined) === null, "unknown addresses are not stocks");
ok(H.stockOf("0x117cc2133c37b721f49de2a7a74833232b3b4c0c").tracks === "SPDR S&P 500 ETF units", "ETFs are named as ETF units");
ok(H.codeHash(PROXY) === H.PROXY_CODE_HASH, "the pinned code hash is the Robinhood beacon proxy");

const tsla = H.stockOf("0x322f0929c4625ed5bad873c95208d54e1c003b2d");
const mock = ({ paused = 0, gpaused = 0, blocked = 0, mult = 10n ** 18n, code = PROXY } = {}) => ({
  call: async (to, data) => {
    const sel = hex(data.slice(0, 4));
    if (sel === "5c975abb") return "0x" + w(to === H.BEACON ? gpaused : paused);
    if (sel === "fbac3951") { if (to !== H.BEACON) throw new Error("execution reverted"); return "0x" + w(blocked); }
    if (sel === "a60bf13d") return "0x" + w(mult);
    throw new Error("unexpected call " + sel);
  },
  code: async () => code,
});
const facts = async (o) => { const m = mock(o); return await H.stockFacts(tsla.address, "0x1111111111111111111111111111111111111111", m.call, m.code); };

let f = await facts();
ok(f.codeOk && !f.paused && !f.blocked && f.multiplier === 1 && H.blockReason("TSLA", f) === null, "a normal stock token passes");
f = await facts({ paused: 1 });
ok(f.paused && /paused TSLA/.test(H.blockReason("TSLA", f)), "a paused token is refused");
f = await facts({ gpaused: 1 });
ok(f.paused && /paused/.test(H.blockReason("TSLA", f)), "Robinhood's global pause is refused");
f = await facts({ blocked: 1 });
ok(f.blocked && /blocked this account/.test(H.blockReason("TSLA", f)), "a blocked account is refused before any swap");
f = await facts({ code: PROXY.replace("e10b6f6b", "e10b6f6c") });
ok(!f.codeOk && /not the Robinhood stock token code/.test(H.blockReason("TSLA", f)), "a contract with other code at a listed address is refused");
f = await facts({ mult: 4n * 10n ** 18n });
ok(f.multiplier === 4 && H.stockNotes(tsla, f).some((x) => /tracks 4\.0000 Tesla shares/.test(x.text)), "a split multiplier is explained");
let threw = false;
try { await H.stockFacts("0x0000000000000000000000000000000000000001", "0x1111111111111111111111111111111111111111", mock().call, mock().code); } catch { threw = true; }
ok(threw, "facts are only read for listed stocks");

const now = 1800000000;
const round = (answer, at) => "0x" + w(1) + w(answer) + w(at) + w(at) + w(1);
let p = await H.feedPrice(tsla.feed, async () => round(37152000000n, now - 3600), now);
ok(p.price === 371.52 && p.fresh, "a Chainlink answer is read with 8 decimals");
p = await H.feedPrice(tsla.feed, async () => round(37152000000n, now - 5 * 86400), now);
ok(!p.fresh, "a price older than four days is stale");
p = await H.feedPrice(tsla.feed, async () => round(0n, now), now);
ok(p === null, "a zero answer is ignored");

ok(H.valueGap(100, 99.7, true).level === "ok", "a normal pool fee is fine");
ok(H.valueGap(100, 97, true).level === "warn", "a 3% gap is a warning");
ok(H.valueGap(100, 88, true).level === "refuse", "a 12% gap is refused");
ok(H.valueGap(100, 50, false).level === "unknown", "with a stale price nothing is refused, only flagged");
ok(H.valueGap(0, 10, true).level === "unknown", "no value means unknown");

const notes = H.stockNotes(tsla, { multiplier: 1 });
ok(notes.length === 3 && notes.every((x) => x.warn) && /debt security issued by Robinhood Assets \(Jersey\) Limited/.test(notes[0].text) && /no voting rights/.test(notes[0].text) && /US persons/.test(notes[2].text) && /Canada, the United Kingdom and Switzerland/.test(notes[2].text) && /mint, burn, pause or block/.test(notes[1].text), "the review names the issuer, the product, its powers and the restricted countries");

console.log(bad ? `${bad} of ${n} FAILED` : `ALL ${n} PASSED`);
if (bad) process.exit(1);
