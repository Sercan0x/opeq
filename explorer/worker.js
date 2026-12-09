import { scanBlock, blockHash, blockTime, verifyBlock, txidOf } from "./lib/pqindex.js";
import * as L from "./lib/legacy.js";

const NETS = { main: ["https://blockstream.info/api", "https://mempool.space/api"], signet: ["https://blockstream.info/signet/api", "https://mempool.space/signet/api"], testnet4: ["https://mempool.space/testnet4/api"] };
const START = { main: null, signet: 334100, testnet4: null };
const SEEDS = { main: [975813, 975838], signet: [], testnet4: [] };
const PER_RUN = 4;
const INDEXED = ["main", "signet"];
const FLOOR = { main: 970000, signet: 330000 };
const PAGES = new Set(["/", "/explorer", "/explorer.html"]);
const FILES = new Set(["/explorer.js", "/explorer.css"]);

async function get(net, path, binary) {
  let last = null;
  for (const base of NETS[net]) {
    try {
      const r = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "user-agent": "opeq-explorer" } });
      if (!r.ok) { last = new Error(`${base}${path} answered ${r.status}`); continue; }
      return binary ? new Uint8Array(await r.arrayBuffer()) : (await r.text()).trim();
    } catch (e) { last = new Error(`${base}${path}: ${e && e.name}`); }
  }
  throw last;
}

const MAX_SATS = 2_100_000_000_000_000;

async function prevOut(net, outpoint) {
  const [ptx, pv] = outpoint.split(":");
  if (!/^[0-9a-f]{64}$/.test(ptx)) throw new Error("bad outpoint");
  const hex = await get(net, `/tx/${ptx}/hex`);
  if (!/^[0-9a-f]+$/.test(hex)) throw new Error("bad transaction hex");
  const tx = L.parseTx(L.unhex(hex));
  if (txidOf(tx) !== ptx) throw new Error("a server sent a transaction that does not match its id");
  const out = tx.outs[Number(pv)];
  if (!out) throw new Error("outpoint does not exist");
  return out;
}

async function indexBlock(env, net, height) {
  const hash = await get(net, `/block-height/${height}`);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("bad block hash");
  const raw = await get(net, `/block/${hash}/raw`, true);
  if (blockHash(raw) !== hash) throw new Error("block does not match its hash");
  const v = verifyBlock(raw);
  const time = blockTime(raw);
  const r = scanBlock(raw);
  const stmts = [];
  const ins = env.DB.prepare("INSERT OR IGNORE INTO events (net, kind, txid, idx, family, value, height, time, outpoint, prev) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)");
  for (const l of r.locks) {
    const value = Number(l.value);
    if (Number.isSafeInteger(value) && value >= 0 && value <= MAX_SATS) stmts.push(ins.bind(net, "lock", l.txid, l.idx, l.family, value, height, time, `${l.txid}:${l.idx}`, null));
  }
  for (const s of r.spends) {
    const out = await prevOut(net, s.prev);
    if (out.script.length !== 34 || out.script[0] !== 0 || out.script[1] !== 32 || L.hex(out.script.subarray(2)) !== s.program) continue;
    const value = Number(out.value);
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SATS) continue;
    stmts.push(ins.bind(net, "spend", s.txid, s.idx, s.family, value, height, time, null, s.prev));
  }
  for (let c = 0; c < r.bigInputs.length; c += 90) {
    const chunk = r.bigInputs.slice(c, c + 90);
    const ph = chunk.map((_, i) => `?${i + 2}`).join(",");
    const known = await env.DB.prepare(`SELECT outpoint, family, value FROM events WHERE net = ?1 AND kind = 'lock' AND outpoint IN (${ph})`).bind(net, ...chunk.map((b) => b.prev)).all();
    const map = new Map((known.results || []).map((k) => [k.outpoint, k]));
    for (const b of chunk) { const k = map.get(b.prev); if (k) stmts.push(ins.bind(net, "spend", b.txid, b.idx, k.family, k.value, height, time, null, b.prev)); }
  }
  stmts.push(env.DB.prepare("INSERT OR REPLACE INTO blocks (net, height, hash, prev) VALUES (?1, ?2, ?3, ?4)").bind(net, height, v.hash, v.prev));
  await env.DB.batch(stmts);
  return v;
}

async function respend(env, net, limit) {
  const open = await env.DB.prepare("SELECT l.txid, l.idx, l.family, l.value, l.outpoint FROM events l WHERE l.net = ?1 AND l.kind = 'lock' AND NOT EXISTS (SELECT 1 FROM events s WHERE s.net = l.net AND s.kind = 'spend' AND s.prev = l.outpoint) ORDER BY l.height LIMIT ?2").bind(net, limit).all();
  const found = [];
  for (const l of open.results || []) {
    const os = JSON.parse(await get(net, `/tx/${l.txid}/outspend/${l.idx}`));
    if (!os || os.spent !== true || !/^[0-9a-f]{64}$/.test(os.txid || "") || !os.status || os.status.confirmed !== true || !Number.isSafeInteger(os.status.block_height)) continue;
    const hex = await get(net, `/tx/${os.txid}/hex`);
    const tx = L.parseTx(L.unhex(hex));
    if (txidOf(tx) !== os.txid) throw new Error("a server sent a spender that does not match its id");
    const i = tx.ins.findIndex((x) => L.hex(x.txid.slice().reverse()) === l.txid && x.vout === l.idx);
    if (i < 0) continue;
    const bhash = await get(net, `/block-height/${os.status.block_height}`);
    const raw = await get(net, `/block/${bhash}/raw`, true);
    if (blockHash(raw) !== bhash) throw new Error("block does not match its hash");
    verifyBlock(raw);
    if (!scanBlock(raw).bigInputs.some((b) => b.txid === os.txid) && !L.hex(raw).includes(hex)) continue;
    await env.DB.prepare("INSERT OR IGNORE INTO events (net, kind, txid, idx, family, value, height, time, outpoint, prev) VALUES (?1, 'spend', ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8)").bind(net, os.txid, i, l.family, l.value, os.status.block_height, blockTime(raw), l.outpoint).run();
    found.push(os.txid);
  }
  return { checked: (open.results || []).length, found };
}

async function linked(env, net, height) {
  return env.DB.prepare("SELECT hash, prev FROM blocks WHERE net = ?1 AND height = ?2").bind(net, height).first();
}

async function backfill(env, net, count) {
  let row = await env.DB.prepare("SELECT next FROM back WHERE net = ?1").bind(net).first();
  if (!row) {
    const st = await env.DB.prepare("SELECT height FROM state WHERE net = ?1").bind(net).first();
    if (!st) throw new Error("forward indexing has not started");
    const start = (START[net] ?? null) !== null ? START[net] - 1 : st.height - 7;
    await env.DB.prepare("INSERT INTO back (net, next) VALUES (?1, ?2)").bind(net, start).run();
    row = { next: start };
  }
  let h = row.next, done = 0;
  while (done < count && h >= FLOOR[net]) {
    const above = await linked(env, net, h + 1);
    const v = await indexBlock(env, net, h);
    if (above && above.prev !== v.hash) throw new Error(`block ${h} does not link to the stored block above it`);
    h--; done++;
    await env.DB.prepare("UPDATE back SET next = ?2 WHERE net = ?1").bind(net, h).run();
  }
  return { next: h, floor: FLOOR[net] };
}

async function indexNet(env, net) {
  const tip = Number(await get(net, `/blocks/tip/height`));
  if (!Number.isSafeInteger(tip) || tip <= 0) throw new Error("bad tip");
  let st = await env.DB.prepare("SELECT height, seeded FROM state WHERE net = ?1").bind(net).first();
  if (!st) {
    const from = (START[net] ?? tip - 6) - 1;
    await env.DB.prepare("INSERT INTO state (net, height, seeded, updated) VALUES (?1, ?2, 0, ?3)").bind(net, from, Date.now()).run();
    st = { height: from, seeded: 0 };
  }
  if (!st.seeded) {
    for (const h of SEEDS[net]) await indexBlock(env, net, h);
    await env.DB.prepare("UPDATE state SET seeded = 1 WHERE net = ?1").bind(net).run();
  }
  let h = st.height;
  for (let n = 0; n < PER_RUN && h < tip - 1; n++) {
    const below = await linked(env, net, h);
    const v = await indexBlock(env, net, h + 1);
    if (below && below.prev !== null && below.hash !== v.prev) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM events WHERE net = ?1 AND height >= ?2").bind(net, h),
        env.DB.prepare("DELETE FROM blocks WHERE net = ?1 AND height >= ?2").bind(net, h),
        env.DB.prepare("UPDATE state SET height = ?2, updated = ?3 WHERE net = ?1").bind(net, h - 1, Date.now()),
      ]);
      return;
    }
    h++;
    await env.DB.prepare("UPDATE state SET height = ?2, updated = ?3 WHERE net = ?1").bind(net, h, Date.now()).run();
  }
}

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "public, max-age=30", "access-control-allow-origin": "*" } });

async function api(env, url) {
  const net = url.searchParams.get("net") || "main";
  if (!Object.prototype.hasOwnProperty.call(NETS, net)) return json({ error: "unknown network" }, 400);
  if (url.pathname === "/api/recent") {
    const limit = Math.min(100, Math.max(1, Math.floor(Number(url.searchParams.get("limit"))) || 30));
    const before = Math.min(2 ** 31, Math.max(0, Math.floor(Number(url.searchParams.get("before"))) || 2 ** 31));
    const r = await env.DB.prepare("SELECT kind, txid, idx, family, value, height, time, prev FROM events WHERE net = ?1 AND height < ?2 ORDER BY height DESC, txid LIMIT ?3").bind(net, before, limit).all();
    return json({ net, events: r.results || [] });
  }
  if (url.pathname === "/api/stats") {
    const r = await env.DB.prepare("SELECT kind, family, COUNT(*) AS n, COALESCE(SUM(value), 0) AS sats FROM events WHERE net = ?1 GROUP BY kind, family").bind(net).all();
    const open = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(value), 0) AS sats FROM events l WHERE l.net = ?1 AND l.kind = 'lock' AND NOT EXISTS (SELECT 1 FROM events s WHERE s.net = l.net AND s.kind = 'spend' AND s.prev = l.outpoint)").bind(net).first();
    const st = await env.DB.prepare("SELECT height, updated FROM state WHERE net = ?1").bind(net).first();
    const run = await env.DB.prepare("SELECT at, error FROM runs WHERE net = ?1").bind(net).first();
    const back = await env.DB.prepare("SELECT next FROM back WHERE net = ?1").bind(net).first();
    return json({ net, rows: r.results || [], openLocks: open || { n: 0, sats: 0 }, indexed: INDEXED.includes(net) ? st || null : null, from: back ? Math.max(back.next + 1, FLOOR[net]) : null, lastRun: run || null, live: INDEXED.includes(net) });
  }
  if (url.pathname === "/api/tx") {
    const txid = url.searchParams.get("txid") || "";
    if (!/^[0-9a-f]{64}$/.test(txid)) return json({ error: "bad txid" }, 400);
    const r = await env.DB.prepare("SELECT kind, txid, idx, family, value, height, time, prev FROM events WHERE net = ?1 AND txid = ?2 UNION SELECT kind, txid, idx, family, value, height, time, prev FROM events WHERE net = ?1 AND prev >= ?3 AND prev < ?4").bind(net, txid, `${txid}:`, `${txid};`).all();
    return json({ net, events: r.results || [] });
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    if (url.pathname === "/api/run") {
      const digest = async (t) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
      const [ga, gb] = await Promise.all([digest(request.headers.get("x-run-key") || ""), digest(env.RUN_KEY || "")]);
      if (!env.RUN_KEY || !crypto.subtle.timingSafeEqual(ga, gb)) return json({ error: "not found" }, 404);
      const out = {};
      for (const net of (url.searchParams.get("net") || Object.keys(NETS).join(",")).split(",").filter((n) => Object.prototype.hasOwnProperty.call(NETS, n))) {
        const t0 = Date.now();
        try { if (url.searchParams.get("respend")) { out[net] = { ok: true, respend: await respend(env, net, Math.min(40, Number(url.searchParams.get("respend")) || 10)) }; continue; } const back = url.searchParams.get("back") ? await backfill(env, net, Math.min(10, Number(url.searchParams.get("back")) || 4)) : (await indexNet(env, net), null); out[net] = { ok: true, ms: Date.now() - t0, back }; } catch (e) { out[net] = { ok: false, error: String(e && e.stack || e).slice(0, 600) }; }
      }
      return new Response(JSON.stringify(out), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (url.pathname.startsWith("/api/")) {
      const cache = caches.default, key = new Request(url.toString(), { method: "GET" });
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = await api(env, url);
      if (res.status === 200) ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    }
    if (PAGES.has(url.pathname) || /^\/(tx|address)\/[0-9A-Za-z]{1,100}$/.test(url.pathname)) {
      const inner = new URL(url);
      inner.pathname = "/explorer";
      inner.search = "";
      return env.ASSETS.fetch(new Request(inner, request));
    }
    if (FILES.has(url.pathname) || url.pathname.startsWith("/lib/") || url.pathname.startsWith("/assets/") || url.pathname === "/app.css") return env.ASSETS.fetch(request);
    return Response.redirect(`https://opeq.io${url.pathname}`, 302);
  },
  async scheduled(event, env, ctx) {
    for (const net of INDEXED) {
      let msg = null;
      try { await indexNet(env, net); } catch (e) { msg = String(e && e.message || e).slice(0, 300); console.log(`index ${net}: ${msg}`); }
      try { await env.DB.prepare("INSERT INTO runs (net, at, error) VALUES (?1, ?2, ?3) ON CONFLICT (net) DO UPDATE SET at = ?2, error = ?3").bind(net, Date.now(), msg).run(); } catch {}
    }
  },
};
