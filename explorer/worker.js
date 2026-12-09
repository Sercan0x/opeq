import { scanBlock, blockHash, blockTime } from "./lib/pqindex.js";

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

async function indexBlock(env, net, height) {
  const hash = await get(net, `/block-height/${height}`);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("bad block hash");
  const raw = await get(net, `/block/${hash}/raw`, true);
  if (blockHash(raw) !== hash) throw new Error("block does not match its hash");
  const time = blockTime(raw);
  const r = scanBlock(raw);
  const stmts = [];
  const ins = env.DB.prepare("INSERT OR IGNORE INTO events (net, kind, txid, idx, family, value, height, time, outpoint, prev) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)");
  for (const l of r.locks) stmts.push(ins.bind(net, "lock", l.txid, l.idx, l.family, Number(l.value), height, time, `${l.txid}:${l.idx}`, null));
  for (const s of r.spends) {
    let value = null;
    try { const [ptx, pv] = s.prev.split(":"); const j = JSON.parse(await get(net, `/tx/${ptx}`)); value = j.vout && j.vout[Number(pv)] ? j.vout[Number(pv)].value : null; } catch {}
    stmts.push(ins.bind(net, "spend", s.txid, s.idx, s.family, value, height, time, null, s.prev));
  }
  if (r.bigInputs.length) {
    const ph = r.bigInputs.map((_, i) => `?${i + 2}`).join(",");
    const known = await env.DB.prepare(`SELECT outpoint, family, value FROM events WHERE net = ?1 AND kind = 'lock' AND outpoint IN (${ph})`).bind(net, ...r.bigInputs.map((b) => b.prev)).all();
    const map = new Map((known.results || []).map((k) => [k.outpoint, k]));
    for (const b of r.bigInputs) { const k = map.get(b.prev); if (k) stmts.push(ins.bind(net, "spend", b.txid, b.idx, k.family, k.value, height, time, null, b.prev)); }
  }
  if (stmts.length) await env.DB.batch(stmts);
  return stmts.length;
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
    await indexBlock(env, net, h);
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
  for (let n = 0; n < PER_RUN && h < tip; n++) {
    await indexBlock(env, net, h + 1);
    h++;
    await env.DB.prepare("UPDATE state SET height = ?2, updated = ?3 WHERE net = ?1").bind(net, h, Date.now()).run();
  }
}

const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "public, max-age=30", "access-control-allow-origin": "*" } });

async function api(env, url) {
  const net = url.searchParams.get("net") || "main";
  if (!Object.prototype.hasOwnProperty.call(NETS, net)) return json({ error: "unknown network" }, 400);
  if (url.pathname === "/api/recent") {
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 30));
    const before = Number(url.searchParams.get("before")) || 2 ** 31;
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
    const r = await env.DB.prepare("SELECT kind, txid, idx, family, value, height, time, prev FROM events WHERE net = ?1 AND (txid = ?2 OR prev LIKE ?3)").bind(net, txid, `${txid}:%`).all();
    return json({ net, events: r.results || [] });
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    if (url.pathname === "/api/run") {
      const key = request.headers.get("x-run-key") || "";
      if (!env.RUN_KEY || key.length !== env.RUN_KEY.length || key !== env.RUN_KEY) return json({ error: "not found" }, 404);
      const out = {};
      for (const net of (url.searchParams.get("net") || Object.keys(NETS).join(",")).split(",").filter((n) => Object.prototype.hasOwnProperty.call(NETS, n))) {
        const t0 = Date.now();
        try { const back = url.searchParams.get("back") ? await backfill(env, net, Math.min(10, Number(url.searchParams.get("back")) || 4)) : (await indexNet(env, net), null); out[net] = { ok: true, ms: Date.now() - t0, back }; } catch (e) { out[net] = { ok: false, error: String(e && e.stack || e).slice(0, 600) }; }
      }
      return new Response(JSON.stringify(out), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (url.pathname.startsWith("/api/")) return api(env, url);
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
