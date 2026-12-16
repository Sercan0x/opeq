import { keccak256 } from "./keccak.js";
import { addressWord, concat } from "./evmwots.js";

export const CHAIN = 4663;
export const BEACON = "0xe10b6f6b275de231345c20d14ab812db62151b00";
export const FACTORY = "0x4783c67b63de2b358ac5951a7d41f47a38f3c046";
export const PROXY_CODE_HASH = "0x6c1fdd40002dcb440c7fff6a84171404d279ccb057803b65826f7546acd65630";
export const ETH_FEED = "0x78f3556b67e17df817d51ef5a990cdaf09e8d3a9";
export const USDG_FEED = "0x61b7e5650328764b076a108eff5fa7282a1b9ad2";
export const FEED_DECIMALS = 8;
export const STALE_S = 4 * 86400;
export const WARN_BPS = 200;
export const REFUSE_BPS = 1000;

export const STOCKS = Object.freeze([
  ["0x322f0929c4625ed5bad873c95208d54e1c003b2d", "TSLA", "Tesla", "Tesla shares", "0x4a1166a659a55625345e9515b32adecea5547c38"],
  ["0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", "NVDA", "NVIDIA", "NVIDIA shares", "0x379ec4f7c378f34a1b47e4f3cbebcbac3e8e9f15"],
  ["0xaf3d76f1834a1d425780943c99ea8a608f8a93f9", "AAPL", "Apple", "Apple shares", "0x6b22a786baa607d76728168703a39ea9c99f2cd0"],
  ["0xe93237c50d904957cf27e7b1133b510c669c2e74", "MSFT", "Microsoft", "Microsoft shares", "0x45c3c877c15e6ba2ebb19ea114ea508d14c1af2e"],
  ["0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3", "GOOGL", "Alphabet", "Alphabet Class A shares", "0xf6f373a037c30f0e5010d854385ca89185ae638b"],
  ["0x12f190a9f9d7d37a250758b26824b97ce941bf54", "AMZN", "Amazon", "Amazon shares", "0xd5a1508ced74c084ebf3cbe853e2c968fb2a651c"],
  ["0xc0d6457c16cc70d6790dd43521c899c87ce02f35", "META", "Meta", "Meta Platforms shares", "0x7c38c00c30bee9378381e7b6135d7283356d71b1"],
  ["0x117cc2133c37b721f49de2a7a74833232b3b4c0c", "SPY", "S&P 500 ETF", "SPDR S&P 500 ETF units", "0x319724394d3a0e3669269846abe664cd621f9f6a"],
  ["0xd5f3879160bc7c32ebb4dc785f8a4f505888de68", "QQQ", "Nasdaq 100 ETF", "Invesco QQQ ETF units", "0x80901d846d5d7b030f26b480776ee3b29374c2ae"],
  ["0x6330d8c3178a418788df01a47479c0ce7ccf450b", "COIN", "Coinbase", "Coinbase shares", "0xa3a468a452940b7d6b69991207b508c609a98ef2"],
  ["0x894e1ec2d74ffe5aef8dc8a9e84686accb964f2a", "PLTR", "Palantir", "Palantir shares", "0x820abedff239034956b7a9d2f0a331f9f075eb4c"],
  ["0x86923f96303d656e4aa86d9d42d1e57ad2023fdc", "AMD", "AMD", "AMD shares", "0x943a29e7ae51a4798823ca9eed2ed533b2a22c72"],
  ["0xff080c8ce2e5feadaca0da81314ae59d232d4afd", "MU", "Micron", "Micron Technology shares", "0x425eefdcf05ed6526c3ce61af99429a228a6d596"],
  ["0xc72b96e0e48ecd4dc75e1e45396e26300bc39681", "INTC", "Intel", "Intel shares", "0x3f390c5c24628ac7c489515402235fead71d1913"],
  ["0xdf0992e440dd0be65bd8439b609d6d4366bf1cb5", "CRCL", "Circle", "Circle Internet Group shares", "0x6652edf64ba3731c4f2d3ce821a0fb1f1f6b482a"],
  ["0x1b0e319c6a659f002271b69db8a7df2f911c153e", "GME", "GameStop", "GameStop shares", "0x27c71df6a64fb476468edf256cf72c038bab5b67"],
  ["0x411efb0e7f985935daec3d4c3ebaea0d0ad7d89f", "SLV", "Silver ETF", "iShares Silver Trust units", "0x209b73908e92ae021826ed79609845451ecba2ce"],
  ["0xa30fa36db767ad9ed3f7a60fc79526fb4d56d344", "USO", "Oil ETF", "United States Oil Fund units", "0x75a9c76ef439e2c7c2e5a34ab105ecfe3766431c"],
  ["0x92fd66527192e3e61d4ddd13322aa222de86f9b5", "SGOV", "Treasury ETF", "iShares 0-3 Month Treasury Bond ETF units", "0xa0df4ee0fff975306345875e3548fcc519577a11"],
].map(([address, symbol, name, tracks, feed]) => Object.freeze({ address, symbol, name, tracks, feed })));

const BY = new Map(STOCKS.map((s) => [s.address, s]));
export const stockOf = (a) => (typeof a === "string" ? BY.get(a.toLowerCase()) || null : null);
export const isStock = (a) => !!stockOf(a);

const enc = new TextEncoder();
const sel = (s) => keccak256(enc.encode(s)).slice(0, 4);
const SEL = { paused: sel("paused()"), isBlocked: sel("isBlocked(address)"), uiMultiplier: sel("uiMultiplier()"), latestRoundData: sel("latestRoundData()") };

const word = (hex, i) => {
  if (typeof hex !== "string" || !/^0x[0-9a-f]*$/i.test(hex) || hex.length < 2 + 64 * (i + 1)) throw new Error("bad answer from the network");
  return BigInt("0x" + hex.slice(2 + 64 * i, 2 + 64 * (i + 1)));
};
const flag = (hex) => word(hex, 0) !== 0n;

export function codeHash(codeHex) {
  const h = keccak256(Uint8Array.from((codeHex.slice(2).match(/../g) || []).map((b) => parseInt(b, 16))));
  return "0x" + [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function stockFacts(address, account, call, getCode) {
  const s = stockOf(address);
  if (!s) throw new Error("not a Robinhood stock token this wallet knows");
  const code = await getCode(s.address);
  const [p, gp, b, m] = await Promise.all([
    call(s.address, SEL.paused), call(BEACON, SEL.paused),
    call(BEACON, concat(SEL.isBlocked, addressWord(account))),
    call(s.address, SEL.uiMultiplier),
  ]);
  return { codeOk: codeHash(code) === PROXY_CODE_HASH, paused: flag(p) || flag(gp), blocked: flag(b), multiplier: Number(word(m, 0)) / 1e18 };
}

export async function feedPrice(feed, call, now = Math.floor(Date.now() / 1000)) {
  const r = await call(feed, SEL.latestRoundData);
  const answer = word(r, 1), updatedAt = Number(word(r, 3));
  if (answer <= 0n || answer >= 1n << 255n) return null;
  return { price: Number(answer) / 10 ** FEED_DECIMALS, updatedAt, fresh: now - updatedAt <= STALE_S };
}

export function blockReason(sym, f) {
  if (!f.codeOk) return `the ${sym} contract is not the Robinhood stock token code this wallet expects. Nothing was signed`;
  if (f.paused) return `Robinhood has paused ${sym} transfers right now, so the swap would fail. Nothing was signed`;
  if (f.blocked) return `Robinhood has blocked this account from holding or moving its stock tokens. Nothing was signed`;
  return null;
}

export function valueGap(payUsd, getUsd, fresh) {
  if (!(payUsd > 0) || !(getUsd >= 0)) return { level: "unknown", bps: null };
  const bps = Math.round((1 - getUsd / payUsd) * 10000);
  if (!fresh) return { level: "unknown", bps };
  if (bps >= REFUSE_BPS) return { level: "refuse", bps };
  if (bps >= WARN_BPS) return { level: "warn", bps };
  return { level: "ok", bps };
}

export const ISSUER = "Robinhood Assets (Jersey) Limited";

export function stockNotes(s, f) {
  const out = [
    { text: `${s.symbol} is a tokenized debt security issued by ${ISSUER} that tracks ${s.tracks}. It gives you economic exposure only: no legal or beneficial rights in the ${s.tracks}, and no voting rights.`, warn: true },
    { text: "The issuer can mint, burn, pause or block these tokens, and can change the code of all its stock tokens at once.", warn: true },
    { text: "Robinhood stock tokens are not offered to US persons, and are restricted in other countries including Canada, the United Kingdom and Switzerland. Check that you may hold them where you live.", warn: true },
  ];
  if (f && f.multiplier && Math.abs(f.multiplier - 1) > 1e-9) out.push({ text: `Dividends and splits are reflected through a multiplier: each ${s.symbol} token now tracks ${f.multiplier.toFixed(4)} ${s.tracks}. Amounts and prices here are per token.` });
  return out;
}
