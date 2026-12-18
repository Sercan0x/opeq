const store = new Map();
globalThis.caches = { default: { match: async (r) => { const v = store.get(r.url); return v ? v.clone() : undefined; }, put: async (r, res) => { store.set(r.url, res.clone()); } } };
const worker = (await import(new URL("./worker.js", import.meta.url).href)).default;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };

const SOL_OWNER = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";
const EVM_OWNER = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const env = {
  UPSTREAM: "https://mainnet.helius-rpc.com/?api-key=SECRETKEY",
  EVM_UPSTREAM: JSON.stringify({ 1: ["https://eth-mainnet.g.alchemy.com/v2/ALCHEMYKEY"], 57073: ["https://ink-mainnet.g.alchemy.com/v2/ALCHEMYKEY"] }),
};
const das = {
  jsonrpc: "2.0", id: 1, result: { items: [
    { id: "JCfTS6dmJZY4NXhjMwHqayGGHUwxp59pzcYhZrYqMBce", interface: "V1_NFT", compression: { compressed: true }, burnt: false, content: { metadata: { name: "Claim your 5000WIF‮", symbol: "X" }, files: [{ cdn_uri: "https://cdn.helius-rpc.com/cdn-cgi/image//https://img.example/a.png" }] }, grouping: [{ group_key: "collection", group_value: "723Vxwr6aYZHNqc8dVQVwchDHUR3cEwZA8zkejdYWKaS", collection_metadata: { name: "Claim" } }], ownership: { frozen: false, delegated: true } },
    { id: "4L4aKpnnPTkWNYuxMHGaQd1xfh2sTn7wJqWw4BV5bGkq", interface: "MplCoreAsset", compression: { compressed: false }, burnt: false, content: { metadata: { name: "Generations #272163" }, files: [{ cdn_uri: "https://evil.example/x.png" }] }, grouping: [{ group_key: "collection", group_value: "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac" }], ownership: {} },
    { id: "AwjD8bQ4e3AY2jJMfQ5BbqD1c7Wq4C9bWhqfiHLX1N9Y", interface: "ProgrammableNFT", compression: { compressed: false }, burnt: true, content: { metadata: { name: "burnt" } } },
    { id: "not a mint", interface: "V1_NFT" },
  ] },
};
const alchemy = {
  ownedNfts: [
    { contract: { address: "0x00000000000000ADc04C56Bf30aC9d3c0aAF14dC", name: "Seaport", isSpam: false }, tokenId: "123", tokenType: "ERC721", name: "Ape", image: { thumbnailUrl: "https://nft-cdn.alchemy.com/eth-mainnet/abc", cachedUrl: "https://nft-cdn.alchemy.com/eth-mainnet/big" } }, { contract: { address: "0x3333333333333333333333333333333333333333" }, tokenId: "5", tokenType: "ERC721", name: "No thumb", image: { cachedUrl: "https://nft-cdn.alchemy.com/eth-mainnet/full", pngUrl: "https://res.cloudinary.com/alchemyapi/image/upload/convert-png/x" }, collection: { name: "Apes" } },
    { contract: { address: "0x1111111111111111111111111111111111111111", isSpam: true }, tokenId: "7", tokenType: "ERC1155", balance: "3", name: "Free mint", image: { cachedUrl: "https://ipfs.io/x" } },
    { contract: { address: "0x2222222222222222222222222222222222222222" }, tokenId: "1", tokenType: "NOT_A_TOKEN" },
    { contract: { address: "bad" }, tokenId: "1", tokenType: "ERC721" },
  ],
  pageKey: "next-page_1",
};
let calls = [];
globalThis.fetch = async (u, init = {}) => {
  const url = String(u);
  calls.push(url);
  if (url.startsWith("https://mainnet.helius-rpc.com/")) return new Response(JSON.stringify(das), { status: 200 });
  if (url.startsWith("https://eth-mainnet.g.alchemy.com/nft/v3/ALCHEMYKEY/getNFTsForOwner")) return new Response(JSON.stringify(alchemy), { status: 200 });
  if (url.startsWith("https://cdn.helius-rpc.com/cdn-cgi/image/width=256,format=jpeg/https://img.example/a.png")) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
  if (url.startsWith("https://nft-cdn.alchemy.com/eth-mainnet/svg")) return new Response("<svg/>", { status: 200, headers: { "content-type": "image/svg+xml" } });
  if (url.startsWith("https://nft-cdn.alchemy.com/eth-mainnet/huge")) return new Response(new Uint8Array(800000), { status: 200, headers: { "content-type": "image/png" } });
  if (url.startsWith("https://nft-cdn.alchemy.com/eth-mainnet/chunked")) return new Response(new ReadableStream({ start(c) { for (let i = 0; i < 20; i++) c.enqueue(new Uint8Array(100000)); c.close(); } }), { status: 200, headers: { "content-type": "image/png" } });
  if (url.startsWith("https://nft-cdn.alchemy.com/eth-mainnet/redirect")) return new Response(null, { status: 302, headers: { location: "https://evil.example/" } });
  return new Response("not found", { status: 404 });
};

const post = (path, body, origin = "https://opeq.io", ip = "203.0.113.9") => worker.fetch(new Request(`https://rpc.opeq.io${path}`, { method: "POST", headers: { "content-type": "application/json", origin, "cf-connecting-ip": ip }, body: JSON.stringify(body) }), env);

let r = await post("/nfts", { net: "solana", owner: SOL_OWNER }, "https://evil.example");
ok(r.status === 403, "an unknown site cannot list NFTs");
r = await post("/nfts", { net: "solana", owner: SOL_OWNER });
let j = await r.json();
ok(r.status === 200 && j.items.length === 2, "burnt and malformed Solana assets are dropped");
const spam = j.items.find((x) => x.id.startsWith("JCfT")), core = j.items.find((x) => x.id.startsWith("4L4a"));
ok(spam.kind === "cnft" && core.kind === "core", "compressed and Core assets are labelled");
ok(spam.name === "Claim your 5000WIF", "control and bidi characters are stripped from names");
ok(spam.image === "https://cdn.helius-rpc.com/cdn-cgi/image/width=256,format=jpeg/https://img.example/a.png", "Helius images are resized through Helius' own CDN");
ok(core.image === null, "an image outside the allowed CDNs is dropped");
ok(core.collection === "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac", "the Core collection address is kept for transfers");
ok(!JSON.stringify(j).includes("SECRETKEY"), "the Helius key never reaches the client");

r = await post("/nfts", { net: "1", owner: EVM_OWNER });
j = await r.json();
ok(r.status === 200 && j.items.length === 3 && j.next === "next-page_1", "EVM NFTs are listed with the next page key");
ok(j.items.find((x) => x.tokenId === "5").image === null, "only Alchemy's small thumbnail is used, never the full-size original");
ok(j.items[0].id === "0x00000000000000adc04c56bf30ac9d3c0aaf14dc:123" && j.items[0].image === "https://nft-cdn.alchemy.com/eth-mainnet/abc", "ERC-721 is normalised with its thumbnail");
ok(j.items[2].kind === "erc1155" && j.items[2].balance === "3" && j.items[2].spam === true && j.items[2].image === null, "ERC-1155 balance and Alchemy's spam flag are kept, IPFS image dropped");
ok(!JSON.stringify(j).includes("ALCHEMYKEY"), "the Alchemy key never reaches the client");
r = await post("/nfts", { net: "57073", owner: EVM_OWNER });
ok(r.status === 400, "Ink, where Alchemy has no NFT API, is refused");
r = await post("/nfts", { net: "solana", owner: EVM_OWNER });
ok(r.status === 400, "an EVM address is refused for Solana");
r = await post("/nfts", { net: "1", owner: EVM_OWNER, page: "a&owner=0x1" });
ok(r.status === 400, "a page key cannot inject query parameters");
r = await post("/nfts", { net: "1", owner: EVM_OWNER, extra: 1 });
ok(r.status === 400, "unknown fields are refused");

r = await post("/nft-image", { u: "https://cdn.helius-rpc.com/cdn-cgi/image//https://img.example/a.png" });
ok(r.status === 200 && r.headers.get("content-type") === "image/jpeg" && (await r.arrayBuffer()).byteLength === 3, "an allowed image is served");
for (const [u, why] of [["https://res.cloudinary.com/someoneelse/image/upload/a.png", "another Cloudinary account"], ["https://evil.example/a.png", "another host"], ["http://nft-cdn.alchemy.com/eth-mainnet/abc", "plain http"], ["https://user:pw@nft-cdn.alchemy.com/x", "credentials in the URL"], ["https://nft-cdn.alchemy.com.evil.example/x", "a look-alike host"]]) {
  r = await post("/nft-image", { u });
  ok(r.status === 400, `an image from ${why} is refused`);
}
r = await post("/nft-image", { u: "https://cdn.helius-rpc.com/cdn-cgi/image//http://img.example/a.png" });
ok(r.status === 400, "a Helius-resized image of a plain http original is refused");
r = await post("/nft-image", { u: "https://cdn.helius-rpc.com/cdn-cgi/image//https://img.example/a.png?track=victim1" });
ok(r.status === 400, "a Helius image URL carrying a query string is refused");
r = await post("/nft-image", { u: "https://nft-cdn.alchemy.com/eth-mainnet/chunked" });
ok(r.status === 413, "an image with no length header is still cut off at the size cap");
r = await post("/nft-image", { u: "https://nft-cdn.alchemy.com/eth-mainnet/svg" });
ok(r.status === 415, "SVG images are refused");
r = await post("/nft-image", { u: "https://nft-cdn.alchemy.com/eth-mainnet/huge" });
ok(r.status === 413, "images over the size cap are refused");
r = await post("/nft-image", { u: "https://nft-cdn.alchemy.com/eth-mainnet/redirect" });
ok(r.status === 502, "a redirect is not followed");

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
