const METHODS = new Set([
  "getAccountInfo", "getBalance", "getMultipleAccounts", "getGenesisHash", "getLatestBlockhash", "getMinimumBalanceForRentExemption",
  "getRecentPrioritizationFees", "getSignatureStatuses", "getSlot", "getTokenAccountBalance", "getTokenAccountsByOwner",
  "sendTransaction", "simulateTransaction", "getSignaturesForAddress", "getTransaction",
  "getVoteAccounts", "getEpochInfo", "getStakeMinimumDelegation",
]);
async function voteAccounts(env, origin, id) {
  const key = new Request("https://rpc.opeq.io/cache/vote-accounts");
  let list = null;
  const hit = await caches.default.match(key);
  if (hit) list = await hit.json();
  if (!list) {
    for (const up of upstreams(env)) {
      try {
        const res = await fetch(up, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getVoteAccounts", params: [{ commitment: "confirmed", keepUnstakedDelinquents: false }] }) });
        if (!res.ok) continue;
        const j = await res.json();
        const cur = j && j.result && Array.isArray(j.result.current) ? j.result.current : null;
        if (!cur) continue;
        list = cur.filter((v) => v && v.epochVoteAccount && typeof v.votePubkey === "string").sort((a, b) => b.activatedStake - a.activatedStake).slice(0, 150)
          .map((v) => ({ votePubkey: v.votePubkey, nodePubkey: v.nodePubkey, commission: v.commission, activatedStake: v.activatedStake, epochVoteAccount: true }));
        await caches.default.put(key, new Response(JSON.stringify(list), { headers: { "content-type": "application/json", "cache-control": "max-age=300" } }));
        break;
      } catch {}
    }
  }
  if (!list) return fail(origin, 502, -32603, "upstream unavailable", id);
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, result: { current: list, delinquent: [] } }), { headers: { ...cors(origin), "content-type": "application/json" } });
}

const EVM_METHODS = new Set([
  "eth_chainId", "eth_blockNumber", "eth_getBalance", "eth_getCode", "eth_call", "eth_estimateGas", "eth_getTransactionCount",
  "eth_sendRawTransaction", "eth_getTransactionReceipt", "eth_getBlockByNumber", "eth_maxPriorityFeePerGas", "eth_gasPrice",
]);
const EVM_SEND = new Set(["eth_sendRawTransaction", "eth_estimateGas"]);
const EVM_CALL = new Set(["eth_call"]);
const NO_RETRY = new Set(["eth_call", "eth_estimateGas"]);
const EVM_DEFAULT = {
  1: ["https://ethereum-rpc.publicnode.com"],
  8453: ["https://mainnet.base.org"],
  42161: ["https://arb1.arbitrum.io/rpc"],
  4663: ["https://rpc.mainnet.chain.robinhood.com"],
  57073: ["https://rpc-qnd.inkonchain.com"],
  56: ["https://bsc-rpc.publicnode.com"],
  99901: ["https://rpc.elysium.kinetiq.xyz"],
  5042: ["https://arc.drpc.org"],
};
const MAX_BODY = 16384;
const FALLBACK = "https://api.mainnet-beta.solana.com";

function allowedOrigin(origin) {
  if (!origin) return null;
  if (origin === "chrome-extension://ppddghgloaomicpgkpodjenaogmhhijj" || origin === "chrome-extension://dlbelakgenghdmdebidomjiaghlkleni") return origin;
  if (origin === "http://127.0.0.1:47821") return origin;
  if (origin === "https://opeq.io" || origin === "https://www.opeq.io" || origin === "https://app.opeq.io") return origin;
  return null;
}

function cors(origin) {
  const h = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
  const ok = allowedOrigin(origin);
  if (ok) {
    h["access-control-allow-origin"] = ok;
    h["access-control-allow-methods"] = "POST, OPTIONS";
    h["access-control-allow-headers"] = "content-type";
    h["access-control-max-age"] = "86400";
    h["vary"] = "origin";
  }
  return h;
}

function fail(origin, status, code, message, id = null) {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }), {
    status, headers: { ...cors(origin), "content-type": "application/json" },
  });
}

function evmUpstreams(env, chain) {
  let custom = {};
  try { custom = JSON.parse(env.EVM_UPSTREAM || "{}"); } catch {}
  const list = (Array.isArray(custom[chain]) ? custom[chain] : []).filter((s) => typeof s === "string" && s.startsWith("https://"));
  return list.length ? list : EVM_DEFAULT[chain] || [];
}

function codeOverrideOk(o) {
  if (!o || typeof o !== "object" || Array.isArray(o)) return false;
  const keys = Object.keys(o);
  if (keys.length !== 1 || !/^0x[0-9a-fA-F]{40}$/.test(keys[0])) return false;
  const v = o[keys[0]];
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).length !== 1 || !Object.prototype.hasOwnProperty.call(v, "code")) return false;
  return typeof v.code === "string" && v.code.length <= 2 + 8192 && /^0x(?:[0-9a-fA-F]{2})*$/.test(v.code);
}

function evmParamsOk(method, p) {
  if (method === "eth_getBlockByNumber") return p.length === 2 && typeof p[0] === "string" && p[1] === false;
  if (method === "eth_call" && p.length === 3) return p[0] && typeof p[0] === "object" && !Array.isArray(p[0]) && typeof p[1] === "string" && codeOverrideOk(p[2]);
  if (method === "eth_call" || method === "eth_estimateGas") return p.length >= 1 && p.length <= 2 && p[0] && typeof p[0] === "object" && !Array.isArray(p[0]) && (p.length === 1 || typeof p[1] === "string");
  if (method === "eth_sendRawTransaction" || method === "eth_getTransactionReceipt") return p.length === 1 && typeof p[0] === "string";
  if (method === "eth_getBalance" || method === "eth_getCode" || method === "eth_getTransactionCount") return p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string";
  return p.length === 0;
}

function upstreams(env) {
  const list = String(env.UPSTREAM || "").split(",").map((s) => s.trim()).filter((s) => s.startsWith("https://"));
  return list.length ? list : [FALLBACK];
}

const seen = new Map();
let pruned = 0;

function localLimited(key, max) {
  const now = Date.now();
  let e = seen.get(key);
  if (!e || now - e.start > 60000) e = { start: now, n: 0 };
  e.n += 1;
  seen.set(key, e);
  if (seen.size > 5000 && now - pruned > 10000) {
    pruned = now;
    for (const [k, v] of seen) if (now - v.start > 60000) seen.delete(k);
    if (seen.size > 20000) seen.clear();
  }
  return e.n > max;
}

async function readCapped(request, max) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(all);
}

function ip6(ip, groups = 3) {
  const v4 = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (v4) return v4[1];
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return full.slice(0, groups).map((g) => parseInt(g || "0", 16).toString(16)).join(":") + `::/${groups * 16}`;
}

async function limited(env, ip, method, evm) {
  const bucket = ip.includes(":") ? ip6(ip.toLowerCase()) : ip;
  const send = method === "sendTransaction" || method === "simulateTransaction" || EVM_SEND.has(method);
  const key = send ? `send:${bucket}` : `${evm ? "evmread" : "read"}:${bucket}`;
  if (localLimited(key, send ? 30 : 300)) return true;
  if (ip.includes(":") && !ip.toLowerCase().startsWith("::ffff:") && localLimited(`${send ? "send" : "read"}32:${ip6(ip.toLowerCase(), 2)}`, send ? 120 : 1200)) return true;
  if (EVM_CALL.has(method) && localLimited(`call:${bucket}`, 120)) return true;
  const binding = send ? env.SEND_LIMIT : env.LIMIT;
  if (binding && !(await binding.limit({ key })).success) return true;
  if (env.GLOBAL && !(await env.GLOBAL.limit({ key: evm ? `evm:${evm}` : "sol" })).success) return true;
  return false;
}

const CG_PRO = "https://pro-api.coingecko.com/api/v3";
const CG_DEMO = "https://api.coingecko.com/api/v3";
const JUP_PRICE = "https://lite-api.jup.ag/price/v3?ids=";
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const COINS = new Set(["solana", "bitcoin", "ethereum", "binancecoin", "hyperliquid", "usd-coin", "tether"]);
const TRUSTED = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const AGREE = 0.2;
const MIN_LIQUIDITY = 1000;
const own = (o, k) => !!o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
const num = (v) => { const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const priceOf = (v) => { const n = num(v); return n !== null && n > 0 ? n : null; };
const yesNo = (v) => (v === "yes" || v === true ? "yes" : v === "no" || v === false ? "no" : "unknown");

function cgKey(env) {
  const raw = String(env.COINGECKO_KEY || "");
  return raw.startsWith("demo:") ? { base: CG_DEMO, header: "x-cg-demo-api-key", key: raw.slice(5) } : { base: CG_PRO, header: "x-cg-pro-api-key", key: raw };
}

async function capped(res) {
  const text = await res.text();
  if (text.length > 262144) throw new Error("answer too large");
  return JSON.parse(text);
}

async function cgGet(env, path) {
  const k = cgKey(env);
  if (!k.key) throw new Error("no coingecko key");
  if (env.CG_LIMIT && !(await env.CG_LIMIT.limit({ key: "cg" })).success) throw new Error("coingecko budget used up for this minute");
  const res = await fetch(k.base + path, { headers: { [k.header]: k.key, accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`coingecko ${res.status}`);
  return capped(res);
}

async function jupGet(mints) {
  const res = await fetch(JUP_PRICE + mints.join(","));
  if (!res.ok) throw new Error(`jupiter ${res.status}`);
  const j = await capped(res);
  const out = {};
  for (const m of mints) if (own(j, m) && j[m]) {
    const pre = j[m].scaledUiConfig && typeof j[m].scaledUiConfig === "object" ? priceOf(j[m].scaledUiConfig.usdPricePrescaled) : null;
    out[m] = { price: pre || priceOf(j[m].usdPrice), liquidity: num(j[m].liquidity), createdAt: typeof j[m].createdAt === "string" ? j[m].createdAt : null };
  }
  return out;
}

async function cached(kind, keys, ttl, load) {
  const out = Object.create(null), missing = [];
  await Promise.all(keys.map(async (k) => {
    const hit = await caches.default.match(new Request(`https://rpc.opeq.io/cache/px/${kind}/${k}`));
    if (hit) { const j = await hit.json().catch(() => null); if (own(j, "p")) { out[k] = j.p; return; } }
    missing.push(k);
  }));
  if (missing.length) {
    const got = await load(missing);
    await Promise.all(missing.map(async (k) => {
      out[k] = own(got, k) ? got[k] : null;
      if (!own(got, k)) return;
      const life = got[k] === null ? ttl * 2 : got[k] && got[k].by === "jupiter" ? 15 : ttl;
      await caches.default.put(new Request(`https://rpc.opeq.io/cache/px/${kind}/${k}`), new Response(JSON.stringify({ p: got[k] }), { headers: { "content-type": "application/json", "cache-control": `max-age=${life}` } }));
    }));
  }
  return out;
}

async function readJson(request, origin, max) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return { err: fail(origin, 415, -32600, "use content-type application/json") };
  if (Number(request.headers.get("content-length") || 0) > max) return { err: fail(origin, 413, -32600, "request too large") };
  const text = await readCapped(request, max);
  if (text === null) return { err: fail(origin, 413, -32600, "request too large") };
  try { const body = JSON.parse(text); if (!body || Array.isArray(body) || typeof body !== "object") throw new Error(); return { body }; }
  catch { return { err: fail(origin, 400, -32700, "invalid json") }; }
}

async function ipLimited(env, request, prefix, max) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const bucket = ip.includes(":") ? ip6(ip.toLowerCase()) : ip;
  if (localLimited(`${prefix}:${bucket}`, max)) return true;
  if (ip.includes(":") && localLimited(`${prefix}32:${ip6(ip.toLowerCase(), 2)}`, max * 4)) return true;
  return !!env.LIMIT && !(await env.LIMIT.limit({ key: `${prefix}:${bucket}` })).success;
}

function gate(origin, request) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (request.method !== "POST") return fail(origin, 405, -32600, "use POST");
  if (!allowedOrigin(origin)) return fail(null, 403, -32600, "origin not allowed");
  return null;
}

async function solPrices(env, mints) {
  return cached("sol", mints, 60, async (miss) => {
    const out = {};
    let jup;
    try { jup = await jupGet(miss); } catch { return out; }
    const listed = miss.filter((m) => jup[m] && jup[m].price && typeof jup[m].liquidity === "number" && jup[m].liquidity >= MIN_LIQUIDITY);
    let cg = null;
    if (listed.length) {
      try {
        const j = await cgGet(env, `/onchain/simple/networks/solana/token_price/${listed.join(",")}`);
        const tp = j && j.data && j.data.attributes && j.data.attributes.token_prices;
        if (tp && typeof tp === "object") cg = tp;
      } catch {}
    }
    for (const m of miss) {
      if (!listed.includes(m)) { out[m] = null; continue; }
      const jp = jup[m].price, cp = cg ? priceOf(own(cg, m) ? cg[m] : null) : null;
      const liq = jup[m].liquidity;
      if (!cg) out[m] = { usd: jp, by: "jupiter", liq };
      else if (cp && Math.abs(cp - jp) / jp <= AGREE) out[m] = { usd: cp, by: "coingecko", liq };
      else out[m] = null;
    }
    return out;
  });
}

async function prices(request, env, origin) {
  const g = gate(origin, request);
  if (g) return g;
  const { body, err } = await readJson(request, origin, 4096);
  if (err) return err;
  if (Object.keys(body).some((k) => k !== "sol" && k !== "coins")) return fail(origin, 400, -32600, "price request not allowed");
  const sol = body.sol === undefined ? [] : body.sol, coins = body.coins === undefined ? [] : body.coins;
  if (!Array.isArray(sol) || !Array.isArray(coins) || sol.length > 30 || coins.length > COINS.size || sol.some((m) => typeof m !== "string" || !B58.test(m)) || coins.some((c) => typeof c !== "string" || !COINS.has(c))) return fail(origin, 400, -32602, "at most 30 Solana mints and known coin ids");
  if (await ipLimited(env, request, "px", 20)) return fail(origin, 429, -32005, "too many price requests, wait a minute");
  try {
    const [s, c] = await Promise.all([
      solPrices(env, [...new Set(sol)]),
      cached("coin", [...new Set(coins)], 60, async (miss) => {
        const out = {};
        try {
          const j = await cgGet(env, `/simple/price?ids=${miss.join(",")}&vs_currencies=usd`);
          if (j && typeof j === "object" && Object.keys(j).length) for (const id of miss) out[id] = own(j, id) ? priceOf(j[id] && j[id].usd) : null;
        } catch {}
        return out;
      }),
    ]);
    await Promise.all(Object.keys(s).filter((m) => s[m]).map((m) => caches.default.put(new Request(`https://rpc.opeq.io/cache/px/seen/${m}`), new Response("1", { headers: { "cache-control": `max-age=${SEEN_TTL}` } })).catch(() => {})));
    const solOut = {}, by = {}, liq = {};
    for (const m of Object.keys(s)) { solOut[m] = s[m] ? s[m].usd : null; if (s[m]) { by[m] = s[m].by; if (typeof s[m].liq === "number") liq[m] = s[m].liq; } }
    return new Response(JSON.stringify({ sol: solOut, coins: c, by, liq }), { headers: { ...cors(origin), "content-type": "application/json" } });
  } catch {
    return fail(origin, 502, -32603, "prices are not available right now");
  }
}

const HIST_DAYS = 30, HIST_SOL = 8, DAY_MS = 86400000;

function dailySeries(j) {
  const list = j && Array.isArray(j.prices) ? j.prices : null;
  if (!list) return null;
  const by = new Map();
  for (const x of list) {
    if (!Array.isArray(x) || x.length < 2) continue;
    const t = num(x[0]), v = priceOf(x[1]);
    if (t === null || v === null) continue;
    by.set(Math.floor(t / DAY_MS) * DAY_MS, v);
  }
  const days = [...by.entries()].sort((a, b) => a[0] - b[0]).slice(-(HIST_DAYS + 1));
  return days.length >= 2 ? days : null;
}

const HIST_CG_MAX = 10, SEEN_TTL = 6 * 3600;

async function pricedMint(m) {
  return !!(await caches.default.match(new Request(`https://rpc.opeq.io/cache/px/seen/${m}`)));
}

async function history(request, env, origin) {
  const g = gate(origin, request);
  if (g) return g;
  const { body, err } = await readJson(request, origin, 4096);
  if (err) return err;
  if (Object.keys(body).some((k) => k !== "sol" && k !== "coins")) return fail(origin, 400, -32600, "history request not allowed");
  const sol = body.sol === undefined ? [] : body.sol, coins = body.coins === undefined ? [] : body.coins;
  if (!Array.isArray(sol) || !Array.isArray(coins) || sol.length > HIST_SOL || coins.length > COINS.size || sol.some((m) => typeof m !== "string" || !B58.test(m)) || coins.some((c) => typeof c !== "string" || !COINS.has(c))) return fail(origin, 400, -32602, `at most ${HIST_SOL} Solana mints and known coin ids`);
  if (await ipLimited(env, request, "hx", 10)) return fail(origin, 429, -32005, "too many history requests, wait a minute");
  const q = `market_chart?vs_currency=usd&days=${HIST_DAYS}&interval=daily`;
  const day = Math.floor(Date.now() / DAY_MS);
  const missing = { sol: [], coins: [] };
  const load = (path, lost, gate = async () => true) => async (miss) => {
    const out = {};
    await Promise.all(miss.map(async (k) => {
      if (!(await gate(k)) || localLimited("hxcg", HIST_CG_MAX)) { lost.push(k); return; }
      try { out[k] = dailySeries(await cgGet(env, path(k))); } catch { lost.push(k); }
    }));
    return out;
  };
  try {
    const [s, c] = await Promise.all([
      cached(`hsol${day}`, [...new Set(sol)], 6 * 3600, load((m) => `/coins/solana/contract/${m}/${q}`, missing.sol, pricedMint)),
      cached(`hcoin${day}`, [...new Set(coins)], 6 * 3600, load((id) => `/coins/${id}/${q}`, missing.coins)),
    ]);
    return new Response(JSON.stringify({ sol: s, coins: c, missing }), { headers: { ...cors(origin), "content-type": "application/json" } });
  } catch {
    return fail(origin, 502, -32603, "price history is not available right now");
  }
}

function sidePools(list, mint) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const a = p && p.attributes, r = p && p.relationships;
    if (!a || !r) continue;
    const base = r.base_token && r.base_token.data && r.base_token.data.id, quote = r.quote_token && r.quote_token.data && r.quote_token.data.id;
    const other = base === `solana_${mint}` ? quote : quote === `solana_${mint}` ? base : null;
    if (!other || !TRUSTED.has(String(other).replace(/^solana_/, ""))) continue;
    const t = a.transactions && a.transactions.h24;
    if (!t || (num(t.unique_traders) || 0) < 10) continue;
    out.push({ buys: num(t.buys) || 0, sells: num(t.sells) || 0 });
  }
  return out;
}

async function tokenCheck(request, env, origin) {
  const g = gate(origin, request);
  if (g) return g;
  const { body, err } = await readJson(request, origin, 512);
  if (err) return err;
  if (Object.keys(body).some((k) => k !== "mint") || typeof body.mint !== "string" || !B58.test(body.mint)) return fail(origin, 400, -32602, "pass one Solana mint");
  if (await ipLimited(env, request, "tc", 10)) return fail(origin, 429, -32005, "too many token checks, wait a minute");
  const mint = body.mint;
  const key = new Request(`https://rpc.opeq.io/cache/tc/${mint}`);
  const hit = await caches.default.match(key);
  if (hit) return new Response(await hit.text(), { headers: { ...cors(origin), "content-type": "application/json" } });
  let jup, jupDown = false;
  try { jup = (await jupGet([mint]))[mint] || null; } catch { jup = null; jupDown = true; }
  let info = null, pools = null;
  if (jup && jup.price) {
    try {
      [info, pools] = await Promise.all([
        cgGet(env, `/onchain/networks/solana/tokens/${mint}/info`),
        cgGet(env, `/onchain/networks/solana/tokens/${mint}/pools?page=1&sort=h24_volume_usd_liquidity_desc`),
      ]);
    } catch { return fail(origin, 502, -32603, "token data is not available right now"); }
  }
  const a = (info && info.data && info.data.attributes) || null;
  const real = sidePools(pools && pools.data, mint);
  const h = (a && a.holders) || {};
  const out = {
    mint, known: !!(a && Object.keys(a).length), traded: jupDown ? null : !!(jup && jup.price),
    name: a && typeof a.name === "string" ? a.name.slice(0, 60) : null, symbol: a && typeof a.symbol === "string" ? a.symbol.slice(0, 20) : null,
    mintAuthority: yesNo(a && a.mint_authority), freezeAuthority: yesNo(a && a.freeze_authority), honeypot: yesNo(a && a.is_honeypot),
    holders: num(h.count), top10: num(h.distribution_percentage && h.distribution_percentage.top_10), devShare: num(a && a.developer_holding_percentage),
    liquidityUsd: jup ? jup.liquidity : null, firstTraded: jup ? jup.createdAt : null, priceUsd: jup ? jup.price : null,
    realPools: real.length, buys24h: real.reduce((n, p) => n + p.buys, 0), sells24h: real.reduce((n, p) => n + p.sells, 0),
    source: { safety: "coingecko", holders: "coingecko", trades: "coingecko", liquidity: "jupiter" }, at: new Date().toISOString(),
  };
  const text = JSON.stringify(out);
  await caches.default.put(key, new Response(text, { headers: { "content-type": "application/json", "cache-control": `max-age=${jupDown ? 20 : 120}` } }));
  return new Response(text, { headers: { ...cors(origin), "content-type": "application/json" } });
}

const NFT_EVM = new Set(["1", "8453", "42161", "4663", "56", "99901"]);
const NFT_IMG_HOSTS = new Set(["cdn.helius-rpc.com", "nft-cdn.alchemy.com", "nft2-cdn.alchemy.com", "res.cloudinary.com"]);
const NFT_IMG_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
const NFT_IMG_MAX = 700000;
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;
const clean = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f­؜​-‏‪-‮⁠-⁩﻿]/g, "").trim().slice(0, n) : "");

function imgUrl(u) {
  if (typeof u !== "string" || u.length > 2048) return null;
  let x;
  try { x = new URL(u); } catch { return null; }
  if (x.protocol !== "https:" || !NFT_IMG_HOSTS.has(x.hostname) || x.username || x.password || x.port) return null;
  if (x.hostname === "res.cloudinary.com" && !/^\/alchemyapi\/image\/upload\/(?:thumbnailv2|convert-png)\//.test(x.pathname)) return null;
  if (x.hostname === "cdn.helius-rpc.com") {
    const m = /^\/cdn-cgi\/image\/[^/]*\/(https:\/\/[^\s?#]+)$/.exec(x.pathname);
    if (x.search || x.hash) return null;
    if (!m) return null;
    return `https://cdn.helius-rpc.com/cdn-cgi/image/width=256,format=jpeg/${m[1]}`;
  }
  return x.toString();
}

function solKind(a) {
  const c = a.compression && a.compression.compressed === true;
  if (c) return "cnft";
  if (a.interface === "MplCoreAsset") return "core";
  if (a.interface === "ProgrammableNFT") return "pnft";
  if (a.interface === "V1_NFT" || a.interface === "V2_NFT" || a.interface === "LEGACY_NFT") return "nft";
  return "other";
}

async function solNfts(env, owner, page) {
  const up = upstreams(env).find((u) => /helius-rpc\.com/.test(u));
  if (!up) return null;
  const res = await fetch(up, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAssetsByOwner", params: { ownerAddress: owner, page, limit: 100, sortBy: { sortBy: "recent_action", sortDirection: "desc" }, displayOptions: { showFungible: false, showCollectionMetadata: true } } }) });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  const r = j && j.result;
  if (!r || !Array.isArray(r.items)) return null;
  const items = [];
  for (const a of r.items) {
    if (!a || typeof a.id !== "string" || !B58.test(a.id) || a.burnt === true) continue;
    const meta = (a.content && a.content.metadata) || {};
    const grp = Array.isArray(a.grouping) ? a.grouping.find((g) => g && g.group_key === "collection" && typeof g.group_value === "string" && B58.test(g.group_value)) : null;
    const file = a.content && Array.isArray(a.content.files) ? a.content.files.find((f) => f && typeof f.cdn_uri === "string") : null;
    items.push({
      id: a.id, kind: solKind(a), name: clean(meta.name, 64), symbol: clean(meta.symbol, 16),
      collection: grp ? grp.group_value : null, collectionName: grp && grp.collection_metadata ? clean(grp.collection_metadata.name, 64) : "",
      image: file ? imgUrl(file.cdn_uri) : null,
      frozen: !!(a.ownership && a.ownership.frozen), delegated: !!(a.ownership && a.ownership.delegated),
      tokenProgram: a.token_info && typeof a.token_info.token_program === "string" && B58.test(a.token_info.token_program) ? a.token_info.token_program : null,
    });
  }
  return { items, next: r.items.length === 100 ? page + 1 : null };
}

function alchemyNft(env, chain) {
  for (const u of evmUpstreams(env, chain)) {
    const m = /^https:\/\/([a-z0-9-]+)\.g\.alchemy\.com\/v2\/([A-Za-z0-9_-]+)$/.exec(u);
    if (m) return `https://${m[1]}.g.alchemy.com/nft/v3/${m[2]}`;
  }
  return null;
}

async function evmNfts(env, chain, owner, pageKey) {
  const base = alchemyNft(env, chain);
  if (!base) return null;
  const q = new URLSearchParams({ owner, withMetadata: "true", pageSize: "100" });
  if (pageKey) q.set("pageKey", pageKey);
  const res = await fetch(`${base}/getNFTsForOwner?${q}`, { headers: { accept: "application/json" } });
  if (!res.ok) return null;
  const j = await res.json().catch(() => null);
  if (!j || !Array.isArray(j.ownedNfts)) return null;
  const items = [];
  for (const n of j.ownedNfts) {
    const c = n && n.contract;
    if (!c || !EVM_ADDR.test(c.address || "") || typeof n.tokenId !== "string" || !/^\d{1,78}$/.test(n.tokenId)) continue;
    const kind = n.tokenType === "ERC721" ? "erc721" : n.tokenType === "ERC1155" ? "erc1155" : null;
    if (!kind) continue;
    const img = n.image || {};
    items.push({
      id: `${c.address.toLowerCase()}:${n.tokenId}`, contract: c.address.toLowerCase(), tokenId: n.tokenId, kind,
      name: clean(n.name, 64), collectionName: clean((n.collection && n.collection.name) || (c.openSeaMetadata && c.openSeaMetadata.collectionName) || c.name, 64),
      balance: typeof n.balance === "string" && /^\d{1,30}$/.test(n.balance) ? n.balance : "1",
      image: imgUrl(img.thumbnailUrl), spam: c.isSpam === true,
    });
  }
  return { items, next: typeof j.pageKey === "string" && j.pageKey.length <= 512 ? j.pageKey : null };
}

async function nfts(request, env, origin) {
  const g = gate(origin, request);
  if (g) return g;
  const { body, err } = await readJson(request, origin, 2048);
  if (err) return err;
  if (Object.keys(body).some((k) => !["net", "owner", "page"].includes(k))) return fail(origin, 400, -32600, "nft request not allowed");
  const net = String(body.net || ""), owner = body.owner;
  const sol = net === "solana";
  if (!sol && !NFT_EVM.has(net)) return fail(origin, 400, -32602, "NFTs are not served for this network");
  if (typeof owner !== "string" || !(sol ? B58.test(owner) : EVM_ADDR.test(owner))) return fail(origin, 400, -32602, "bad owner address");
  const page = body.page === undefined || body.page === null ? null : body.page;
  if (sol ? !(page === null || (Number.isSafeInteger(page) && page >= 1 && page <= 50)) : !(page === null || (typeof page === "string" && page.length <= 512 && /^[A-Za-z0-9_\-=:.+/]+$/.test(page)))) return fail(origin, 400, -32602, "bad page");
  if (await ipLimited(env, request, "nft", 30)) return fail(origin, 429, -32005, "too many NFT requests, wait a minute");
  const key = new Request(`https://rpc.opeq.io/cache/nft/${net}/${sol ? owner : owner.toLowerCase()}/${encodeURIComponent(String(page || ""))}`);
  const hit = await caches.default.match(key);
  if (hit) return new Response(hit.body, { headers: { ...cors(origin), "content-type": "application/json" } });
  let out = null;
  try { out = sol ? await solNfts(env, owner, page || 1) : await evmNfts(env, net, owner.toLowerCase(), page); } catch { out = null; }
  if (!out) return fail(origin, 502, -32603, "NFTs are not available right now");
  const text = JSON.stringify(out);
  await caches.default.put(key, new Response(text, { headers: { "content-type": "application/json", "cache-control": "max-age=30" } }));
  return new Response(text, { headers: { ...cors(origin), "content-type": "application/json" } });
}

async function readBytes(res, max) {
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return all;
}

async function nftImage(request, env, origin) {
  const g = gate(origin, request);
  if (g) return g;
  const { body, err } = await readJson(request, origin, 4096);
  if (err) return err;
  const u = imgUrl(body.u);
  if (!u || Object.keys(body).length !== 1) return fail(origin, 400, -32602, "image not allowed");
  if (await ipLimited(env, request, "nimg", 240)) return fail(origin, 429, -32005, "too many image requests, wait a minute");
  const key = new Request(`https://rpc.opeq.io/cache/nimg/${encodeURIComponent(u)}`);
  let res = await caches.default.match(key);
  if (!res) {
    try { res = await fetch(u, { headers: { accept: "image/png,image/jpeg,image/gif,image/webp,image/avif" }, redirect: "manual" }); } catch { res = null; }
    if (!res || res.status !== 200) return fail(origin, 502, -32603, "image not available");
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!NFT_IMG_TYPES.has(type) || Number(res.headers.get("content-length") || 0) > NFT_IMG_MAX) return fail(origin, 415, -32603, "image type not allowed");
    const buf = await readBytes(res, NFT_IMG_MAX);
    if (!buf) return fail(origin, 413, -32603, "image too large");
    res = new Response(buf, { headers: { "content-type": type, "cache-control": "max-age=86400" } });
    await caches.default.put(key, res.clone());
  }
  const type = res.headers.get("content-type");
  return new Response(res.body, { headers: { ...cors(origin), "content-type": type } });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin");
    const url = new URL(request.url);
    if (url.pathname === "/prices") return prices(request, env, origin);
    if (url.pathname === "/history") return history(request, env, origin);
    if (url.pathname === "/token-check") return tokenCheck(request, env, origin);
    if (url.pathname === "/nfts") return nfts(request, env, origin);
    if (url.pathname === "/nft-image") return nftImage(request, env, origin);
    const evm = /^\/evm\/(\d{1,10})$/.exec(url.pathname);
    if (url.pathname !== "/" && !evm) return fail(origin, 404, -32601, "not found");
    if (evm && !evmUpstreams(env, evm[1]).length) return fail(origin, 404, -32601, "network not served");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    if (request.method !== "POST") return fail(origin, 405, -32600, "use POST");
    if (!allowedOrigin(origin)) return fail(null, 403, -32600, "origin not allowed");
    if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return fail(origin, 415, -32600, "use content-type application/json");
    const len = Number(request.headers.get("content-length") || 0);
    if (len > MAX_BODY) return fail(origin, 413, -32600, "request too large");
    const text = await readCapped(request, MAX_BODY);
    if (text === null) return fail(origin, 413, -32600, "request too large");
    let body;
    try { body = JSON.parse(text); } catch { return fail(origin, 400, -32700, "invalid json"); }
    if (!body || Array.isArray(body) || typeof body !== "object") return fail(origin, 400, -32600, "batch requests are not supported");
    const id = typeof body.id === "number" || typeof body.id === "string" ? body.id : null;
    if (body.jsonrpc !== "2.0" || typeof body.method !== "string" || !(evm ? EVM_METHODS : METHODS).has(body.method)) return fail(origin, 403, -32601, "method not allowed", id);
    if (body.params !== undefined && !Array.isArray(body.params)) return fail(origin, 400, -32602, "params must be an array", id);
    if (evm && !evmParamsOk(body.method, body.params || [])) return fail(origin, 400, -32602, "params not allowed", id);
    if (body.method === "getMultipleAccounts" && !(Array.isArray(body.params?.[0]) && body.params[0].length <= 100)) return fail(origin, 400, -32602, "at most 100 accounts", id);
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    if (await limited(env, ip, body.method, evm ? evm[1] : null)) return fail(origin, 429, -32005, "too many requests, slow down", id);
    if (!evm && body.method === "getVoteAccounts") return voteAccounts(env, origin, id);
    const out = JSON.stringify({ jsonrpc: "2.0", id, method: body.method, params: body.params || [] });
    let last = null;
    for (const up of evm ? evmUpstreams(env, evm[1]) : upstreams(env)) {
      try {
        const res = await fetch(up, { method: "POST", headers: { "content-type": "application/json" }, body: out });
        if ((res.status === 429 || res.status >= 500) && !NO_RETRY.has(body.method)) { last = res.status; continue; }
        return new Response(res.body, { status: res.status, headers: { ...cors(origin), "content-type": "application/json" } });
      } catch {
        last = "network";
      }
    }
    return fail(origin, 502, -32603, `upstream unavailable (${last})`, id);
  },
};
