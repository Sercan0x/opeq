import { pubkey, b58encode } from "./solana.js";
import { keccak256 } from "./keccak.js";
import { addressWord, word, concat as econcat } from "./evmwots.js";

export const CORE = pubkey("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
export const SYSTEM = new Uint8Array(32);
export const EVM_NETS = new Set([1, 8453, 42161, 4663, 56, 99901]);
export const KINDS = new Set(["nft", "pnft", "core", "cnft", "other", "erc721", "erc1155"]);
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ADDR = /^0x[0-9a-f]{40}$/;
const IMG_HOSTS = ["https://cdn.helius-rpc.com/", "https://nft-cdn.alchemy.com/", "https://nft2-cdn.alchemy.com/", "https://res.cloudinary.com/alchemyapi/image/upload/thumbnailv2/", "https://res.cloudinary.com/alchemyapi/image/upload/convert-png/"];
const SPAM = /claim|airdrop|reward|redeem|voucher|giveaway|free\s*mint|visit|bonus|gift|winner|\b(?:www\.|https?:)|\.(?:com|io|xyz|net|org|app|fun|site|pro|vip|top|gg|me|co|promo|live|lol|ai|so)\b|\$\s?\d|\d+\s?(?:sol|usdc|usdt|eth)\b/i;

const text = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f­؜​-‏‪-‮⁠-⁩﻿]/g, "").trim().slice(0, n) : "");

function checkItem(x, sol) {
  if (!x || typeof x !== "object" || typeof x.id !== "string" || !KINDS.has(x.kind)) return null;
  const image = typeof x.image === "string" && IMG_HOSTS.some((h) => x.image.startsWith(h)) && x.image.length <= 2048 ? x.image : null;
  const base = { id: x.id, kind: x.kind, name: text(x.name, 64), collectionName: text(x.collectionName, 64), image };
  if (sol) {
    if (!B58.test(x.id) || ["erc721", "erc1155"].includes(x.kind)) return null;
    const collection = typeof x.collection === "string" && B58.test(x.collection) ? x.collection : null;
    const tokenProgram = typeof x.tokenProgram === "string" && B58.test(x.tokenProgram) ? x.tokenProgram : null;
    return { ...base, symbol: text(x.symbol, 16), collection, tokenProgram, frozen: x.frozen === true, delegated: x.delegated === true, spam: false };
  }
  if (!["erc721", "erc1155"].includes(x.kind) || typeof x.contract !== "string" || !ADDR.test(x.contract) || typeof x.tokenId !== "string" || !/^\d{1,78}$/.test(x.tokenId) || x.id !== `${x.contract}:${x.tokenId}`) return null;
  const balance = typeof x.balance === "string" && /^\d{1,30}$/.test(x.balance) ? BigInt(x.balance) : 1n;
  return { ...base, contract: x.contract, tokenId: BigInt(x.tokenId), balance, spam: x.spam === true };
}

export async function fetchNfts(base, net, owner, page = null, { fetchFn = fetch, timeoutMs = 15000 } = {}) {
  const sol = net === "solana";
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchFn(`${base}/nfts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ net: sol ? "solana" : String(net), owner, ...(page === null ? {} : { page }) }), signal: ctl.signal });
  } finally { clearTimeout(t); }
  const j = await res.json().catch(() => null);
  if (!res.ok || !j || !Array.isArray(j.items)) throw new Error((j && j.error && j.error.message) || "NFTs are not available right now");
  const items = [];
  const seen = new Set();
  for (const raw of j.items.slice(0, 200)) {
    const x = checkItem(raw, sol);
    if (x && !seen.has(x.id)) { seen.add(x.id); items.push(x); }
  }
  const next = sol ? (Number.isSafeInteger(j.next) && j.next > 1 && j.next <= 50 ? j.next : null) : (typeof j.next === "string" && j.next.length <= 512 ? j.next : null);
  return { items, next };
}

export function looksSpam(x) {
  return x.spam || SPAM.test(x.name) || SPAM.test(x.collectionName || "");
}

export function hidden(x) {
  return looksSpam(x) || x.kind === "cnft" || x.kind === "other";
}

export function sendable(x) {
  if (x.kind === "erc721" || x.kind === "erc1155") return null;
  if (x.frozen) return "This NFT is frozen in your wallet, often because it is staked or locked by an app, so it cannot be sent.";
  if (x.kind === "nft" || x.kind === "core") return null;
  if (x.kind === "pnft") return "Sending programmable NFTs is not supported yet.";
  if (x.kind === "cnft") return "Sending compressed NFTs is not supported yet.";
  return "Sending this kind of NFT is not supported yet.";
}

export function coreTransfer(asset, collection, owner, to) {
  const opt = (k) => [k || CORE, false, false];
  return [CORE, [[asset, false, true], opt(collection), [owner, true, true], [owner, true, false], [to, false, false], opt(null), opt(null)], new Uint8Array([14, 0])];
}

const enc = new TextEncoder();
const sel = (s) => keccak256(enc.encode(s)).slice(0, 4);
const SEL721 = sel("safeTransferFrom(address,address,uint256)");
const SEL1155 = sel("safeTransferFrom(address,address,uint256,uint256,bytes)");

export function evmTransfer(x, from, to, amount = 1n) {
  if (x.kind === "erc721") return { to: x.contract, value: 0n, data: econcat(SEL721, addressWord(from), addressWord(to), word(x.tokenId)) };
  if (x.kind === "erc1155") {
    if (amount < 1n || amount > x.balance) throw new Error(`you hold ${x.balance} of this NFT`);
    return { to: x.contract, value: 0n, data: econcat(SEL1155, addressWord(from), addressWord(to), word(x.tokenId), word(amount), word(160n), word(0n)) };
  }
  throw new Error("not an EVM NFT");
}

const imgCache = new Map();
export async function imageData(base, url, { fetchFn = fetch } = {}) {
  if (!url) return null;
  if (imgCache.has(url)) return imgCache.get(url);
  const p = (async () => {
    const res = await fetchFn(`${base}/nft-image`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ u: url }) });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    if (!res.ok || !["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"].includes(type)) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > 700000) return null;
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return `data:${type};base64,${btoa(s)}`;
  })().catch(() => null);
  imgCache.set(url, p);
  p.then((v) => { if (!v && imgCache.get(url) === p) imgCache.delete(url); });
  if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value);
  return p;
}

const T22_SAFE = new Set([3, 18, 19, 20, 21, 22, 23]);
export function nftMintProblem(data, token2022) {
  if (!(data instanceof Uint8Array) || data.length < 82 || data[45] !== 1) return "this NFT's mint is not initialised";
  if (data[44] !== 0) return "this is not a single NFT: its token has decimals";
  let supply = 0n;
  for (let i = 7; i >= 0; i--) supply = (supply << 8n) | BigInt(data[36 + i]);
  if (supply !== 1n) return `this is not a single NFT: ${supply} of it exist`;
  if (!token2022 || data.length <= 82) return null;
  if (data.length < 166 || data[165] !== 1) return "this NFT's mint has an unknown layout";
  for (let o = 166; o + 4 <= data.length;) {
    const type = data[o] | (data[o + 1] << 8), len = data[o + 2] | (data[o + 3] << 8);
    if (type === 0 && len === 0) break;
    if (!T22_SAFE.has(type)) return `this NFT uses a Token-2022 feature (extension ${type}) that can take a fee, run extra code or block transfers, so the wallet will not send it`;
    o += 4 + len;
  }
  return null;
}

export const label = (x) => x.name || (x.collectionName ? `${x.collectionName} item` : x.id.length > 20 ? `${x.id.slice(0, 6)}…${x.id.slice(-4)}` : x.id);
export const idText = (x) => (x.contract ? `${x.contract} #${x.tokenId}` : b58encode(pubkey(x.id)));
