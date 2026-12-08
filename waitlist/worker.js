function json(status, data) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

function same(a, b) {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function api(request, env, name) {
  if (request.method === "GET" && name === "export") {
    if (!env.ADMIN || !same(request.headers.get("Authorization") || "", `Bearer ${env.ADMIN}`)) return json(401, { error: "unauthorized" });
    const { results } = await env.DB.prepare("SELECT id, email, x_handle, post_url, created_at FROM waitlist ORDER BY id").all();
    return json(200, results);
  }
  if (name === "join") return json(410, { error: "The waitlist is closed. OPEQ is live at opeq.io." });
  return json(404, { error: "not found" });
}

const EXPLORER_FILES = new Set(["/explorer.html", "/explorer.js", "/explorer.css", "/app.css", "/scan.css"]);

function explorer(request, env, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  if (url.pathname === "/" || url.pathname === "/explorer" || url.pathname === "/explorer.html") {
    const inner = new URL(url);
    inner.pathname = "/explorer.html";
    return env.ASSETS.fetch(new Request(inner, request));
  }
  if (EXPLORER_FILES.has(url.pathname) || url.pathname.startsWith("/lib/") || url.pathname.startsWith("/assets/")) return env.ASSETS.fetch(request);
  return Response.redirect(`https://opeq.io${url.pathname}${url.search}`, 302);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === "explorer.opeq.io") return explorer(request, env, url);
    if (url.pathname === "/explorer" || url.pathname === "/explorer.html") return Response.redirect(`https://explorer.opeq.io/${url.search}`, 301);
    if (url.pathname.startsWith("/api/waitlist/")) return api(request, env, url.pathname.slice("/api/waitlist/".length));
    if (url.pathname === "/waitlist.html" || url.pathname === "/waitlist") return Response.redirect(`${url.origin}/`, 301);
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },
};
