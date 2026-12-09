import { scanBlock, blockHash, blockTime } from "./lib/pqindex.js";

const NETS = { main: "https://mempool.space/api", signet: "https://mempool.space/signet/api", testnet4: "https://mempool.space/testnet4/api" };
const START = { main: null, signet: 334100, testnet4: null };
const SEEDS = { main: [975813, 975838], signet: [], testnet4: [] };
const PER_RUN = 3;
const PAGES = new Set(["/", "/explorer", "/explorer.html"]);
const FILES = new Set(["/explorer.js", "/explorer.css"]);

async function get(url, binary) {
  const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20000), headers: { "user-agent": "opeq-explorer" } });
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return binary ? new Uint8Array(await r.arrayBuffer()) : (await r.text()).trim();
}

async function indexBlock(env, net, height) {
  const api = NETS[net];
  const hash = await get(`${api}/block-height/${height}`);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("bad block hash");
  const raw = await get(`${api}/block/${hash}/raw`, true);
  if (blockHash(raw) !== hash) throw new Error("block does not match its hash");
  const time = blockTime(raw);
  const r = scanBlock(raw);
  const stmts = [];
  const ins = env.DB.prepare("INSERT OR IGNORE INTO events (net, kind, txid, idx, family, value, height, time, outpoint, prev) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)");
  for (const l of r.locks) stmts.push(ins.bind(net, "lock", l.txid, l.idx, l.family, Number(l.value), height, time, `${l.txid}:${l.idx}`, null));
  for (const s of r.spends) {
    let value = null;
    try { const [ptx, pv] = s.prev.split(":"); const j = JSON.parse(await get(`${api}/tx/${ptx}`)); value = j.vout && j.vout[Number(pv)] ? j.vout[Number(pv)].value : null; } catch {}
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

async function indexNet(env, net) {
  const api = NETS[net];
  const tip = Number(await get(`${api}/blocks/tip/height`));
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
    return json({ net, rows: r.results || [], openLocks: open || { n: 0, sats: 0 }, indexed: st || null });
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
    for (const net of Object.keys(NETS)) {
      try { await indexNet(env, net); } catch (e) { console.log(`index ${net}: ${e.message}`); }
    }
  },
};
