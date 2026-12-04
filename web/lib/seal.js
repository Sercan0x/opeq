import { sha256 } from "./sha256.js";
import { sign, toBytes32 } from "./secp256k1.js";
import { compressed, hash160, hex, unhex, dsha, sighash, concat, der, varint, u32, u64, txidBytes, segwitEncode, NETWORKS } from "./bitcoin.js";
import * as OTS from "./ots.js";

const enc = new TextEncoder();
export const PACT_TITLE = "PACT/v1: Bitcoin quantum-sunset proof of address control";
export const NETWORK_NAMES = { main: "bitcoin-mainnet", signet: "bitcoin-signet" };
export const SALT_TAG = "OPEQ PACT salt v1";

export function taggedHash(tag, ...parts) {
  const t = sha256(enc.encode(tag));
  return sha256(t, t, ...parts);
}
export const messageHash = (m) => taggedHash("BIP0322-signed-message", typeof m === "string" ? enc.encode(m) : m);

export function toSpend(script, msgHash) {
  const scriptSig = concat(Uint8Array.of(0x00, 0x20), msgHash);
  const raw = concat(u32(0), varint(1), new Uint8Array(32), u32(0xffffffff), varint(scriptSig.length), scriptSig, u32(0), varint(1), u64(0), varint(script.length), script, u32(0));
  return hex(dsha(raw).reverse());
}

export function signMessage(priv, message) {
  const pub = compressed(priv);
  const pkh = hash160(pub);
  const script = concat(Uint8Array.of(0x00, 0x14), pkh);
  const spend = toSpend(script, messageHash(message));
  const opReturn = Uint8Array.of(0x6a);
  const tx = { version: 0, locktime: 0, inputs: [{ txid: spend, vout: 0, sequence: 0 }], outputs: [{ value: 0n, script: opReturn }] };
  const { r, s } = sign(sighash(tx, 0, pkh, 0n), priv);
  const sig = concat(der(r, s), Uint8Array.of(1));
  const witness = concat(Uint8Array.of(2), varint(sig.length), sig, varint(pub.length), pub);
  const input = concat(txidBytes(spend), u32(0), Uint8Array.of(0), u32(0));
  const output = concat(u64(0), varint(1), opReturn);
  const stripped = concat(u32(0), varint(1), input, varint(1), output, u32(0));
  const full = concat(u32(0), Uint8Array.of(0, 1), varint(1), input, varint(1), output, witness, u32(0));
  return { script, toSpend: spend, toSign: hex(dsha(stripped).reverse()), simple: witness, full };
}

export function pactSalt(priv, script) {
  return sha256(enc.encode(SALT_TAG), toBytes32(priv), script);
}

export function pactMessage(net, script, salt) {
  if (!NETWORK_NAMES[net]) throw new Error("unknown Bitcoin network");
  return [PACT_TITLE, `network=${NETWORK_NAMES[net]}`, `scriptPubKey=${hex(script)}`, `salt=${hex(salt)}`].join("\n");
}

export function pactCommitment(salt, proof) {
  return sha256(enc.encode("PACT/v1 commitment"), salt, sha256(proof));
}

export function pact(priv, net) {
  const pkh = hash160(compressed(priv));
  const script = concat(Uint8Array.of(0x00, 0x14), pkh);
  const salt = pactSalt(priv, script);
  const message = pactMessage(net, script, salt);
  const signed = signMessage(priv, message);
  return { address: segwitEncode(NETWORKS[net].hrp, 0, pkh), script, salt, message, proof: signed.full, commitment: pactCommitment(salt, signed.full) };
}

const b64 = (b) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function cleanSeals(v) {
  const out = Object.create(null);
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [a, s] of Object.entries(v).slice(0, 2000)) {
    if (!/^(bc|tb)1[02-9ac-hj-np-z]{20,80}$/.test(a) || !s || typeof s !== "object" || typeof s.c !== "string" || !/^[0-9a-f]{64}$/.test(s.c) || typeof s.t !== "string" || s.t.length > 40000 || !Number.isFinite(s.at)) continue;
    let tree;
    try { tree = treeOf(s); } catch { continue; }
    const now = Date.now();
    const height = Number.isInteger(s.height) && OTS.anchors(tree).some((x) => x.height === s.height && x.size === 32) ? s.height : null;
    out[a] = { c: s.c, t: s.t, at: Math.min(s.at, now), tried: Number.isFinite(s.tried) ? Math.min(s.tried, now) : 0, height, time: height !== null && Number.isFinite(s.time) ? s.time : 0 };
  }
  return out;
}

export const treeOf = (s) => OTS.parse(unb64(s.t), unhex(s.c));

export async function seal(priv, net, opts) {
  const p = pact(priv, net);
  const { tree, calendars } = await OTS.stamp(p.commitment, opts);
  return { address: p.address, record: { c: hex(p.commitment), t: b64(OTS.serialize(tree)), at: Date.now(), tried: 0, height: null, time: 0 }, calendars };
}

export async function confirm(record, blockRoot, opts) {
  const tree = treeOf(record);
  const changed = await OTS.upgrade(tree, opts);
  const next = { ...record, tried: Date.now() };
  const v = await OTS.verify(tree, blockRoot);
  if (v) { next.height = v.height; next.time = v.time; if (changed) next.t = b64(OTS.serialize(tree)); }
  return next;
}

export function kitEntry(priv, net, record, withProof = false) {
  const p = pact(priv, net);
  if (hex(p.commitment) !== record.c) throw new Error(`the seal for ${p.address} does not match its key`);
  return {
    address: p.address,
    scriptPubKey: hex(p.script),
    salt: hex(p.salt),
    message: p.message,
    bip322_full_signature: withProof ? b64(p.proof) : null,
    commitment: record.c,
    opentimestamps_file: b64(OTS.file(treeOf(record))),
    bitcoin_block: record.height,
  };
}
