import * as NF from "../lib/nfts.js";
import { pubkey, b58encode } from "../lib/solana.js";

let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL", m); } };
const hex = (b) => Buffer.from(b).toString("hex");
const reply = (j, status = 200) => async () => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });

const sol = await NF.fetchNfts("https://rpc.opeq.io", "solana", "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY", null, { fetchFn: reply({ items: [
  { id: "4L4aKpnnPTkWNYuxMHGaQd1xfh2sTn7wJqWw4BV5bGkq", kind: "core", name: "Gen #1", collection: "CCryptUfeFSZ3Fgc9FLeKrhLVAP67FSqi1GuVoj9CRac", image: "https://cdn.helius-rpc.com/cdn-cgi/image/width=256,format=jpeg/https://x/a.png" },
  { id: "4L4aKpnnPTkWNYuxMHGaQd1xfh2sTn7wJqWw4BV5bGkq", kind: "core", name: "duplicate" },
  { id: "JCfTS6dmJZY4NXhjMwHqayGGHUwxp59pzcYhZrYqMBce", kind: "cnft", name: "Claim your 5000WIF", image: "https://evil.example/a.png" },
  { id: "AwjD8bQ4e3AY2jJMfQ5BbqD1c7Wq4C9bWhqfiHLX1N9Y", kind: "nft", name: "Visit rayd.promo for 500 SOL", frozen: true },
  { id: "0x1111111111111111111111111111111111111111:1", kind: "erc721" },
  { id: "AwjD8bQ4e3AY2jJMfQ5BbqD1c7Wq4C9bWhqfiHLX1N9Z", kind: "weird" },
], next: 2 }) });
ok(sol.items.length === 3 && sol.next === 2, "Solana list keeps valid items once, drops EVM and unknown kinds");
const [core, cnft, frozen] = sol.items;
ok(core.image && cnft.image === null, "an image outside the allowed CDNs is dropped on the client too");
ok(!NF.hidden(core) && NF.hidden(cnft) && NF.hidden(frozen), "compressed and scam-named NFTs are hidden, a normal one is shown");
ok(NF.looksSpam({ name: "Visit rayd.promo for 500 SOL", collectionName: "" }) && NF.looksSpam({ name: "$GIFT #1312", collectionName: "" }) && !NF.looksSpam({ name: "Mad Lads #8412", collectionName: "Mad Lads" }), "spam names are recognised without flagging normal ones");
ok(NF.sendable(core) === null && /frozen/.test(NF.sendable(frozen)) && /compressed/.test(NF.sendable(cnft)) && /programmable/.test(NF.sendable({ kind: "pnft" })), "only plain and Core NFTs can be sent, frozen ones never");

const owner = pubkey("86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY"), to = pubkey("AwjD8bQ4e3AY2jJMfQ5BbqD1c7Wq4C9bWhqfiHLX1N9Y"), asset = pubkey(core.id), col = pubkey(core.collection);
let [prog, accs, data] = NF.coreTransfer(asset, col, owner, to);
ok(b58encode(prog) === "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d" && hex(data) === "0e00", "Core TransferV1 is discriminator 14 with no compression proof, as on chain");
ok(accs.length === 7 && b58encode(accs[0][0]) === core.id && accs[0][2] && b58encode(accs[1][0]) === core.collection && accs[2][1] && accs[2][2] && accs[3][1] && !accs[3][2] && b58encode(accs[4][0]) === b58encode(to) && b58encode(accs[5][0]) === b58encode(NF.CORE) && b58encode(accs[6][0]) === b58encode(NF.CORE), "Core accounts: asset, collection, payer, authority, new owner, then program placeholders");
[, accs] = NF.coreTransfer(asset, null, owner, to);
ok(b58encode(accs[1][0]) === b58encode(NF.CORE), "an asset without a collection passes the program id in the collection slot");

const evm = await NF.fetchNfts("https://rpc.opeq.io", 1, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", null, { fetchFn: reply({ items: [
  { id: "0x00000000000000adc04c56bf30ac9d3c0aaf14dc:123", contract: "0x00000000000000adc04c56bf30ac9d3c0aaf14dc", tokenId: "123", kind: "erc721", name: "Ape" },
  { id: "0x1111111111111111111111111111111111111111:7", contract: "0x1111111111111111111111111111111111111111", tokenId: "7", kind: "erc1155", balance: "3", spam: true },
  { id: "0x2222222222222222222222222222222222222222:9", contract: "0x2222222222222222222222222222222222222222", tokenId: "8", kind: "erc721" },
  { id: "4L4aKpnnPTkWNYuxMHGaQd1xfh2sTn7wJqWw4BV5bGkq", kind: "core" },
], next: "pk" }) });
ok(evm.items.length === 2 && evm.next === "pk", "EVM list drops items whose id does not match contract and token id, and Solana items");
const [e721, e1155] = evm.items;
ok(NF.hidden(e1155) && !NF.hidden(e721), "Alchemy's spam flag hides an NFT");
const from = "0x3333333333333333333333333333333333333333", dest = "0x4444444444444444444444444444444444444444";
let c = NF.evmTransfer(e721, from, dest);
ok(c.to === e721.contract && c.value === 0n && hex(c.data).startsWith("42842e0e") && c.data.length === 100 && hex(c.data).endsWith((123).toString(16).padStart(64, "0")), "ERC-721 uses safeTransferFrom(from, to, id)");
c = NF.evmTransfer(e1155, from, dest, 2n);
ok(hex(c.data).startsWith("f242432a") && c.data.length === 196, "ERC-1155 uses safeTransferFrom(from, to, id, amount, empty data)");
let threw = false;
try { NF.evmTransfer(e1155, from, dest, 4n); } catch { threw = true; }
ok(threw, "sending more ERC-1155 copies than held is refused");

let failed = false;
try { await NF.fetchNfts("https://rpc.opeq.io", "solana", "x", null, { fetchFn: reply({ error: { message: "bad owner address" } }, 400) }); } catch (e) { failed = /bad owner/.test(e.message); }
ok(failed, "a server error is shown, not an empty list");

const img = (type, body) => async () => new Response(body, { status: 200, headers: { "content-type": type } });
ok((await NF.imageData("https://rpc.opeq.io", "https://nft-cdn.alchemy.com/a", { fetchFn: img("image/png", new Uint8Array([137, 80])) })) === "data:image/png;base64,iVA=", "an image becomes a data URL");
ok((await NF.imageData("https://rpc.opeq.io", "https://nft-cdn.alchemy.com/svg", { fetchFn: img("image/svg+xml", "<svg/>") })) === null, "an SVG answer is never shown");
ok((await NF.imageData("https://rpc.opeq.io", null)) === null, "no image means no request");

const mint = (supply, dec = 0, ext = null) => {
  const d = new Uint8Array(ext ? 170 + ext.length : 82);
  d[44] = dec; d[45] = 1;
  let v = BigInt(supply); for (let i = 0; i < 8; i++) { d[36 + i] = Number(v & 255n); v >>= 8n; }
  if (ext) { d[165] = 1; d.set(ext, 166); }
  return d;
};
const tlv = (type, len) => { const b = new Uint8Array(4 + len); b[0] = type & 255; b[1] = type >> 8; b[2] = len & 255; b[3] = len >> 8; return b; };
ok(NF.nftMintProblem(mint(1), false) === null, "a plain one-of-one mint can be sent");
ok(/2 of it exist/.test(NF.nftMintProblem(mint(2), false)), "a 0-decimal token with supply 2 is not treated as an NFT");
ok(/decimals/.test(NF.nftMintProblem(mint(1, 6), false)), "a token with decimals is not an NFT");
ok(NF.nftMintProblem(mint(1, 0, new Uint8Array([...tlv(18, 64), ...tlv(19, 10)])), true) === null, "a Token-2022 NFT with only metadata extensions can be sent");
ok(/extension 1\b/.test(NF.nftMintProblem(mint(1, 0, tlv(1, 108)), true)), "a Token-2022 NFT with a transfer fee is refused");
ok(/extension 14\b/.test(NF.nftMintProblem(mint(1, 0, new Uint8Array([...tlv(18, 64), ...tlv(14, 64)])), true)), "a transfer hook anywhere in the extensions is refused");
ok(/extension 9\b/.test(NF.nftMintProblem(mint(1, 0, tlv(9, 0)), true)), "a non-transferable NFT is refused");
ok(/not initialised/.test(NF.nftMintProblem(new Uint8Array(82), false)), "an uninitialised mint is refused");

console.log(bad ? `${bad} of ${n} FAILED` : `ALL ${n} PASSED`);
if (bad) process.exit(1);
