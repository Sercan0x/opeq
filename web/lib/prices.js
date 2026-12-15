export const ATTRIBUTION = { text: "Data from CoinGecko", href: "https://www.coingecko.com/en/api" };
export const CHECK_CREDIT = "Pool liquidity from Jupiter.";
export const STABLES = new Set(["EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo"]);
export const TRUSTED_VALUE_LIQUIDITY = 100000;
export const WARN_GAP_BPS = 300;
export const REFUSE_GAP_BPS = 2500;
const DAY = 86400000;

async function post(base, path, body, fetchFn, timeoutMs) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchFn(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || typeof j !== "object" || j.error) throw new Error("price data is not available right now");
    return j;
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "price data did not arrive in time" : e.message || "price data is not available right now");
  } finally { clearTimeout(t); }
}

const positive = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

export async function fetchPrices(base, { sol = [], coins = [] } = {}, { fetchFn = fetch, timeoutMs = 8000 } = {}) {
  const out = { sol: {}, coins: {}, by: {}, liq: {} };
  const mints = [...new Set(sol)];
  for (let i = 0; i < mints.length || (i === 0 && coins.length); i += 30) {
    const j = await post(base, "/prices", { sol: mints.slice(i, i + 30), coins: i === 0 ? coins.slice(0, 10) : [] }, fetchFn, timeoutMs);
    for (const [k, v] of Object.entries(j.sol || {})) if (mints.includes(k)) out.sol[k] = positive(v);
    for (const [k, v] of Object.entries(j.by || {})) if (mints.includes(k) && (v === "coingecko" || v === "jupiter")) out.by[k] = v;
    for (const [k, v] of Object.entries(j.liq || {})) if (mints.includes(k)) { const n = positive(v); if (n) out.liq[k] = n; }
    if (i === 0) for (const [k, v] of Object.entries(j.coins || {})) if (coins.includes(k)) out.coins[k] = positive(v);
  }
  return out;
}

export async function tokenCheck(base, mint, { fetchFn = fetch, timeoutMs = 10000 } = {}) {
  const j = await post(base, "/token-check", { mint }, fetchFn, timeoutMs);
  if (j.mint !== mint) throw new Error("the token check answered for another token");
  return j;
}

export function usdOf(amount, decimals, price) {
  if (price === null || price === undefined || typeof amount !== "bigint") return null;
  const d = BigInt(decimals);
  const whole = Number(amount / 10n ** d) + Number(amount % 10n ** d) / 10 ** decimals;
  const v = whole * price;
  return Number.isFinite(v) ? v : null;
}

export function formatUsd(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "no price";
  if (v === 0) return "$0";
  if (v < 0.01) return "under $0.01";
  if (v < 1000) return `$${v.toFixed(2)}`;
  return `$${Math.round(v).toLocaleString("en-US")}`;
}

export function sellable(value, liquidity) {
  if (value === null || value === undefined) return null;
  if (!positive(liquidity) || liquidity < TRUSTED_VALUE_LIQUIDITY) return null;
  return value > liquidity / 2 ? null : value;
}

export function gapBps(payUsd, getUsd) {
  if (!positive(payUsd) || getUsd === null || getUsd === undefined || !Number.isFinite(getUsd)) return null;
  return Math.round(((payUsd - getUsd) / payUsd) * 10000);
}

export function gapNote(payUsd, getUsd) {
  const g = gapBps(payUsd, getUsd);
  if (g === null) return { level: "unknown", bps: null, text: "The wallet could not compare this swap with the market price, so check the amount you receive yourself." };
  const pct = (Math.abs(g) / 100).toFixed(1);
  if (g >= REFUSE_GAP_BPS) return { level: "refuse", bps: g, text: `You would get ${pct}% less than the market value of what you pay. That is far off, so the wallet will not sign this swap.` };
  if (g >= WARN_GAP_BPS) return { level: "danger", bps: g, text: `You would get ${pct}% less than the market value of what you pay. The pool is small or its price is off. Try a smaller amount.` };
  if (g <= -1000) return { level: "caution", bps: g, text: `The quote is ${pct}% above the market price, so one of the prices is off. Check the amount you receive.` };
  return { level: "ok", bps: g, text: g > 0 ? `You get about ${pct}% less than market value, which covers pool fees and price movement.` : "You get about the market value of what you pay." };
}

function age(createdAt, now) {
  const t = Date.parse(createdAt || "");
  return Number.isFinite(t) ? now - t : null;
}

export function verdict(c, now = Date.now(), { listed = false, token2022 = false, chain = null, stock = null, keysChanged = false } = {}) {
  const lines = [];
  const worst = (a, b) => (a === "yes" || b === "yes" ? "yes" : b === "no" || a === "no" ? "no" : "unknown");
  if (c && chain) c = { ...c, mintAuthority: worst(c.mintAuthority, chain.mintAuthority), freezeAuthority: worst(c.freezeAuthority, chain.freezeAuthority) };
  if (chain) token2022 = chain.token2022;
  const add = (level, text) => lines.push({ level, text });
  if (!c || c.traded === false) {
    add("danger", "There is no reliable market price for this token, so you may not be able to sell it for anything. Only buy it if you got the address from the project itself.");
    return { level: "danger", lines };
  }
  if (c.traded === null && !c.known) {
    add("caution", "The token check is not available right now. Check the mint address against the project's own site before you buy.");
    return { level: "caution", lines };
  }
  if (!c.known) add("caution", "CoinGecko has no safety data on this token yet. It may be very new.");
  if (c.honeypot === "yes") add("danger", "This token looks like a trap: people can buy it but not sell it.");
  if (keysChanged) add("danger", "This address is on OPEQ's xStocks list, but its issuer keys on Solana no longer match Backed's. Check with Backed before you buy.");
  if (stock) {
    add("caution", `This token tracks ${stock.tracks}. It is issued by Backed (xStocks), which says each token is backed by the real asset held by a custodian. You hold a claim on Backed, not the asset itself, and get no voting rights.`);
    add("caution", "Backed can mint, freeze, pause, move or burn balances, adjust balances for dividends and change transfer rules, as its terms allow.");
    add("caution", "Backed does not offer xStocks to US persons or to residents of some other countries. Check that you may hold them where you live.");
  }
  else if (listed && (c.mintAuthority === "yes" || c.freezeAuthority === "yes")) add("ok", "This is a well-known token. Its issuer can mint more and freeze balances, which is normal for a regulated stablecoin.");
  else {
    if (c.mintAuthority === "yes") add("danger", "Its creator can still make more of it at any time, which can make your share worth less.");
    else if (c.mintAuthority === "unknown" && c.known && !listed) add("caution", "CoinGecko could not tell whether its creator can make more of it.");
    if (c.freezeAuthority === "yes") add("danger", "Its creator can freeze your tokens, so you might never be able to sell or send them.");
    else if (c.freezeAuthority === "unknown" && c.known && !listed) add("caution", "CoinGecko could not tell whether its creator can freeze your tokens.");
  }
  const liq = positive(c.liquidityUsd);
  if (!liq) add("caution", "The wallet could not see how much money sits in its trading pools.");
  else if (liq < 10000) add("danger", `Only ${formatUsd(liq)} sits in its trading pools. Even a small sale can move the price a lot.`);
  else if (liq < 100000) add("caution", `${formatUsd(liq)} sits in its trading pools. Large amounts will get a worse price.`);
  else add("ok", `${formatUsd(liq)} sits in its trading pools.`);
  const a = age(c.firstTraded, now);
  if (a === null) add("caution", "The wallet could not see when this token first traded.");
  else if (a < DAY) add("danger", "It first traded less than a day ago. New tokens often lose most of their value fast.");
  else if (a < 7 * DAY) add("caution", `It first traded ${Math.max(1, Math.floor(a / DAY))} days ago.`);
  if (typeof c.top10 === "number") {
    if (c.top10 >= 80 && !listed) add("danger", `The 10 largest holders own ${c.top10.toFixed(0)}% of it. A few wallets can crash the price.`);
    else if (c.top10 >= 50 && !listed) add("caution", `The 10 largest holders own ${c.top10.toFixed(0)}% of it.`);
    else add("ok", `The 10 largest holders own ${c.top10.toFixed(0)}% of it, spread across ${typeof c.holders === "number" ? c.holders.toLocaleString("en-US") : "many"} holders.`);
  } else if (c.known) add("caution", "CoinGecko has no holder data for it, so the wallet cannot tell how spread out it is.");
  if (typeof c.devShare === "number" && c.devShare >= 20 && !listed) add("caution", `Its creator still holds ${c.devShare.toFixed(0)}% of it.`);
  const trades = (c.buys24h || 0) + (c.sells24h || 0);
  if (trades >= 20 && c.sells24h > c.buys24h * 1.5) add("caution", `More people sold than bought in the last day (${c.sells24h.toLocaleString("en-US")} sales, ${c.buys24h.toLocaleString("en-US")} buys).`);
  else if (trades < 20 && !listed) add("caution", "Almost nobody traded it in the last day.");
  if (c.mintAuthority === "no" && c.freezeAuthority === "no" && !(chain && chain.pausable)) add("ok", "Nobody can make more of it or freeze your tokens.");
  if (token2022 && chain) {
    if (!chain.risks.length) add("ok", "It is a Token-2022 token with none of the risky extras: no transfer fee, no transfer hook, no permanent delegate.");
    else if (stock && chain.scale && chain.scale !== 1) add("ok", `Dividends are paid by raising balances: other wallets show ${chain.scale.toFixed(4)} ${stock.symbol} for each 1 ${stock.symbol} shown here.`);
    for (const r of chain.risks) {
      if (stock && !/right now|runs extra program code|cannot be transferred/.test(r.text)) continue;
      add(listed && !stock && r.level === "danger" ? "caution" : r.level, r.text);
    }
  } else if (token2022) add("caution", "This is a Token-2022 token. CoinGecko does not check its extra features; the wallet checks them on chain when you review the swap.");
  const complete = listed || (c.known && c.mintAuthority === "no" && c.freezeAuthority === "no" && typeof c.top10 === "number" && !!liq && a !== null);
  let level = lines.some((l) => l.level === "danger") ? "danger" : lines.some((l) => l.level === "caution") ? "caution" : "ok";
  if (level === "ok" && !complete) level = "caution";
  return { level, lines };
}

export function badge(level) {
  return level === "danger" ? "Risky" : level === "caution" ? "Be careful" : "Safe so far";
}

export function headline(v) {
  return v.level === "danger" ? "Risky: read before you buy" : v.level === "caution" ? "Some things to know" : "No red flags found";
}
