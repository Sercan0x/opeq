const worker = (await import(new URL("./worker.js", import.meta.url).href)).default;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
let upstream = 0;
globalThis.fetch = async () => { upstream++; return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: 5 }), { status: 200 }); };
const env = { RPC_URL: "https://upstream.example/solana" };
const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [] });
const send = (headers) => worker.fetch(new Request("https://rpc.opeq.io/", { method: "POST", headers: { "content-type": "application/json", ...headers }, body }), env);

let r = await send({});
ok(r.status === 403 && upstream === 0, "a request with no Origin is refused before it reaches the paid upstream");
r = await send({ origin: "https://evil.example" });
ok(r.status === 403 && upstream === 0, "a request from an unknown site is refused");
for (const o of ["chrome-extension://ppddghgloaomicpgkpodjenaogmhhijj", "http://127.0.0.1:47821", "https://opeq.io", "https://app.opeq.io"]) {
  const before = upstream;
  r = await send({ origin: o });
  ok(r.status === 200 && upstream === before + 1, `the wallet's own origin ${o} is served`);
}
let blocked = 0;
for (let i = 0; i < 1300; i++) {
  const res = await worker.fetch(new Request("https://rpc.opeq.io/", { method: "POST", headers: { "content-type": "application/json", origin: "https://opeq.io", "cf-connecting-ip": `2001:db8:${(i % 4000).toString(16)}::1` }, body }), env);
  if (res.status === 429) blocked++;
}
ok(blocked > 0, `spreading requests over many /48 networks inside one /32 still hits a ceiling (${blocked} of 1300 refused)`);

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
