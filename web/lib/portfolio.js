export const DAY = 86400000;
export const RANGES = [7, 30];
export const HIST_SOL = 8;
export const NATIVE_COIN = Object.freeze({ sol: "solana", btc: "bitcoin", 1: "ethereum", 8453: "ethereum", 42161: "ethereum", 4663: "ethereum", 57073: "ethereum", 56: "binancecoin", 99901: "hyperliquid" });
export const DOLLAR_NATIVE = Object.freeze(new Set([5042]));

const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function cleanSeries(v) {
  if (!Array.isArray(v) || v.length < 2 || v.length > 40) return null;
  const out = [];
  let last = -Infinity;
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [t, x] = p;
    if (!Number.isSafeInteger(t) || t % DAY !== 0 || t <= last || !positive(x)) return null;
    out.push([t, x]);
    last = t;
  }
  return out;
}

export function histKey(item) {
  if (!item || !positive(item.usd)) return null;
  if (typeof item.coin === "string") return `coin:${item.coin}`;
  if (typeof item.mint === "string" && B58.test(item.mint)) return `sol:${item.mint}`;
  return null;
}

export function wanted(items) {
  const coins = new Set(), sol = new Map();
  for (const it of items) {
    const k = histKey(it);
    if (!k) continue;
    if (k.startsWith("coin:")) coins.add(k.slice(5));
    else sol.set(k.slice(4), (sol.get(k.slice(4)) || 0) + it.usd);
  }
  const mints = [...sol.entries()].sort((a, b) => b[1] - a[1]).slice(0, HIST_SOL).map(([m]) => m).sort();
  return { coins: [...coins].sort(), sol: mints };
}

export function parseHistory(j, asked) {
  const out = new Map();
  if (!j || typeof j !== "object") return out;
  for (const id of asked.coins) { const s = j.coins && Object.prototype.hasOwnProperty.call(j.coins, id) ? cleanSeries(j.coins[id]) : null; if (s) out.set(`coin:${id}`, s); }
  for (const m of asked.sol) { const s = j.sol && Object.prototype.hasOwnProperty.call(j.sol, m) ? cleanSeries(j.sol[m]) : null; if (s) out.set(`sol:${m}`, s); }
  return out;
}

export function missingOf(j, asked) {
  const m = j && typeof j === "object" && j.missing && typeof j.missing === "object" ? j.missing : null;
  if (!m) return false;
  const has = (list, k) => Array.isArray(list) && list.includes(k);
  return asked.coins.some((k) => has(m.coins, k)) || asked.sol.some((k) => has(m.sol, k));
}

export async function fetchHistory(base, asked, { fetchFn = fetch, timeoutMs = 10000 } = {}) {
  if (!asked.coins.length && !asked.sol.length) return { hist: new Map(), missing: false };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchFn(`${base}/history`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(asked), signal: ctl.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error) throw new Error("price history is not available right now");
    return { hist: parseHistory(j, asked), missing: missingOf(j, asked) };
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "price history did not arrive in time" : e.message || "price history is not available right now");
  } finally { clearTimeout(t); }
}

export function totals(items) {
  let usd = 0, unpriced = 0;
  const nets = new Map();
  for (const it of items) {
    const n = nets.get(it.net) || { net: it.net, usd: 0, unpriced: 0 };
    if (positive(it.usd)) { usd += it.usd; n.usd += it.usd; }
    else if (it.usd === null || it.usd === undefined) { unpriced++; n.unpriced++; }
    nets.set(it.net, n);
  }
  return { usd, unpriced, nets: [...nets.values()].sort((a, b) => b.usd - a.usd) };
}

function priceAt(s, t) {
  let p = s[0][1];
  for (const [d, x] of s) { if (d > t) break; p = x; }
  return p;
}

export function series(items, hist, days, now = Date.now()) {
  const today = Math.floor(now / DAY) * DAY;
  const points = [];
  for (let i = days; i >= 1; i--) points.push(today - i * DAY);
  let flat = 0;
  const vals = points.map(() => 0);
  let nowTotal = 0;
  for (const it of items) {
    if (!positive(it.usd)) continue;
    nowTotal += it.usd;
    const s = hist.get(histKey(it));
    if (!s) { flat += it.usd; continue; }
    const ref = s[s.length - 1][1];
    points.forEach((t, i) => { vals[i] += it.usd * (priceAt(s, t) / ref); });
  }
  points.forEach((_, i) => { vals[i] += flat; });
  const out = points.map((t, i) => [t, vals[i]]);
  out.push([now, nowTotal]);
  const first = out[0][1];
  return { points: out, change: first > 0 ? (nowTotal - first) / first : null, flatUsd: flat };
}

export function formatChange(c) {
  if (c === null || !Number.isFinite(c)) return "";
  const pct = Math.abs(c * 100);
  const s = pct < 0.05 ? "0.0" : pct.toFixed(pct < 10 ? 1 : 0);
  return `${c > 0 && s !== "0.0" ? "+" : c < 0 && s !== "0.0" ? "-" : ""}${s}%`;
}

export function sparkPath(points, w, h, pad = 2) {
  if (!points.length) return "";
  const ys = points.map((p) => p[1]);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo;
  const t0 = points[0][0], t1 = points[points.length - 1][0], ts = t1 - t0 || 1;
  return points.map(([t, v], i) => `${i ? "L" : "M"}${(((t - t0) / ts) * (w - 2 * pad) + pad).toFixed(1)} ${(hi === lo ? h / 2 : h - pad - ((v - lo) / span) * (h - 2 * pad)).toFixed(1)}`).join("");
}
