import * as B from "../lib/bitcoin.js";
import * as S from "../lib/seal.js";
import * as O from "../lib/ots.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const b64 = (b) => Buffer.from(b).toString("base64");

const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function wif(s) { let n = 0n; for (const c of s) n = n * 58n + BigInt(A.indexOf(c)); let h = n.toString(16); if (h.length % 2) h = "0" + h; const b = B.unhex(h); return BigInt("0x" + B.hex(b.slice(1, 33))); }
const priv = wif("L3VFeEujGtevx9w18HD1fhRbCH67Az2dpCymeRE1SoPK6XQtaN2k");
const addr = "bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l";

console.log("BIP-322 vectors");
ok(B.hex(S.messageHash("")) === "c90c269c4f8fcbe6880f72a721ddfbf1914268a794cbb21cfafee13770ae19f1", "message hash of the empty message matches BIP-322");
ok(B.hex(S.messageHash("Hello World")) === "f0eb03b1a75ac6d9847f55c624a99169b5dccba2a31f5b23bea77ba270de0a7a", "message hash of Hello World matches BIP-322");
const script = B.outputScript(addr, "main");
ok(S.toSpend(script, S.messageHash("")) === "c5680aa69bb8d860bf82d4e9cd3504b55dde018de765a91bb566283c545a99a7", "to_spend txid for the empty message matches BIP-322");
ok(S.toSpend(script, S.messageHash("Hello World")) === "b79d196740ad5217771c1098fc4a4b51e0535c32236c71f1ea4d61a2d603352b", "to_spend txid for Hello World matches BIP-322");
const e = S.signMessage(priv, ""), h = S.signMessage(priv, "Hello World");
ok(B.hex(e.script) === B.hex(script), "the test key controls the BIP-322 test address");
ok(e.toSign === "1e9654e951a5ba44c8604c4de6c67fd78a27e81dcadcfe1edf638ba3aaebaed6", "to_sign txid for the empty message matches BIP-322");
ok(h.toSign === "88737ae86f2077145f93cc4b153ae9a1cb8d56afa511988c149c5c8c9d93bddf", "to_sign txid for Hello World matches BIP-322");
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn, N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const md = (a, m) => ((a % m) + m) % m;
const pw = (b, x, m) => { let r = 1n; b = md(b, m); while (x) { if (x & 1n) r = r * b % m; b = b * b % m; x >>= 1n; } return r; };
const inv = (a, m) => pw(a, m - 2n, m);
const add = (p1, p2) => { if (!p1) return p2; if (!p2) return p1; if (p1[0] === p2[0] && md(p1[1] + p2[1], P) === 0n) return null; const l = p1[0] === p2[0] ? md(3n * p1[0] * p1[0] * inv(2n * p1[1], P), P) : md((p2[1] - p1[1]) * inv(p2[0] - p1[0], P), P); const x = md(l * l - p1[0] - p2[0], P); return [x, md(l * (p1[0] - x) - p1[1], P)]; };
const mul = (k, pt) => { let r = null; while (k) { if (k & 1n) r = add(r, pt); pt = add(pt, pt); k >>= 1n; } return r; };
const Gp = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
function checkSimple(w, msg) {
  if (w[0] !== 2) return false;
  const sl = w[1], sig = w.slice(2, 2 + sl), pub = w.slice(3 + sl);
  if (sig[sig.length - 1] !== 1 || pub.length !== 33) return false;
  const rl = sig[3], r = BigInt("0x" + B.hex(sig.slice(4, 4 + rl))), s = BigInt("0x" + B.hex(sig.slice(6 + rl, 6 + rl + sig[5 + rl])));
  const x = BigInt("0x" + B.hex(pub.slice(1))); let y = pw(md(x ** 3n + 7n, P), (P + 1n) / 4n, P); if ((y & 1n) !== BigInt(pub[0] & 1)) y = P - y;
  const pkh = B.hash160(pub), spend = S.toSpend(B.concat(Uint8Array.of(0, 20), pkh), S.messageHash(msg));
  const z = BigInt("0x" + B.hex(B.sighash({ version: 0, locktime: 0, inputs: [{ txid: spend, vout: 0, sequence: 0 }], outputs: [{ value: 0n, script: Uint8Array.of(0x6a) }] }, 0, pkh, 0n)));
  const si = inv(s, N), R = add(mul(md(z * si, N), Gp), mul(md(r * si, N), [x, y]));
  return !!R && md(R[0], N) === r && s <= N / 2n;
}
ok(checkSimple(e.simple, "") && checkSimple(h.simple, "Hello World"), "the BIP-322 signatures verify with an independent ECDSA check (low-S)");
ok(!checkSimple(h.simple, "Hello Worle"), "the same signature does not verify for another message");
const vec = Buffer.from("AkcwRAIgZRfIY3p7/DoVTty6YZbWS71bc5Vct9p9Fia83eRmw2QCICK/ENGfwLtptFluMGs2KsqoNSk89pO7F29zJLUx9a/sASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI=", "base64");
ok(checkSimple(new Uint8Array(vec), "Hello World"), "the independent check accepts the published BIP-322 Hello World signature");
ok(B.hex(B.dsha(h.full.slice(0, 4), h.full.slice(6, h.full.length - 4 - h.simple.length), h.full.slice(-4)).reverse()) === h.toSign, "the full signature is the to_sign transaction with its witness");

console.log("PACT");
const p = S.pact(priv, "main");
ok(p.address === addr, "the PACT names the key's own address");
ok(p.message.split("\n").length === 4 && p.message.startsWith("PACT/v1: Bitcoin quantum-sunset proof of address control\nnetwork=bitcoin-mainnet\nscriptPubKey=0014"), "the PACT message has the four published lines");
ok(B.hex(p.commitment) === B.hex(sha256(new TextEncoder().encode("PACT/v1 commitment"), p.salt, sha256(p.proof))), "commitment = SHA256(tag || salt || SHA256(proof))");
ok(B.hex(S.pact(priv, "main").commitment) === B.hex(p.commitment), "the seal rebuilds from the key alone, nothing else to back up");
ok(B.hex(S.pact(priv, "signet").commitment) !== B.hex(p.commitment), "a signet seal differs from a mainnet one");
ok(!B.hex(p.commitment).includes(B.hex(B.compressed(priv)).slice(2, 20)), "the commitment does not carry the public key");

console.log("OpenTimestamps format");
const d = sha256(new TextEncoder().encode("opeq"));
const tree = { msg: d, atts: [], ops: [
  { op: "append", arg: B.unhex("aa"), next: { msg: null, atts: [], ops: [] } },
  { op: "prepend", arg: B.unhex("bb"), next: { msg: null, atts: [], ops: [] } },
] };
tree.ops[0].next = { msg: O.apply(tree.ops[0], d), atts: [], ops: [{ op: "sha256", next: null }] };
tree.ops[0].next.ops[0].next = { msg: sha256(tree.ops[0].next.msg), atts: [{ kind: O.BITCOIN, payload: Uint8Array.of(0xd0, 0x86, 0x03) }], ops: [] };
const uri = new TextEncoder().encode("https://a.pool.opentimestamps.org");
tree.ops[1].next = { msg: O.apply(tree.ops[1], d), atts: [{ kind: O.PENDING, payload: Uint8Array.from([uri.length, ...uri]) }], ops: [] };
const bytes = O.serialize(tree);
const back = O.parse(bytes, d);
ok(B.hex(O.serialize(back)) === B.hex(bytes), "a forked timestamp survives a round trip");
ok(O.anchors(back)[0].height === 50000 && O.pending(back) === 1, "Bitcoin height and pending calendar read back");
const f = O.file(back);
ok(B.hex(O.serialize(O.readFile(f))) === B.hex(bytes), "an .ots file reads back to the same timestamp");
let bad = 0;
for (const junk of [Uint8Array.of(0x09), Uint8Array.of(0xf0, 0xff, 0xff, 0xff, 0x0f), Uint8Array.of(0x08), new Uint8Array(0)]) { try { O.parse(junk, d); } catch { bad++; } }
ok(bad === 4, "unknown operations, huge fields and truncated timestamps are refused");
const deep = new Uint8Array(600).fill(0xf2);
let deepRefused = false; try { O.parse(deep, d); } catch { deepRefused = true; }
ok(deepRefused, "an endlessly deep timestamp is refused");

console.log("calendar handling");
const root = tree.ops[0].next.ops[0].next.msg;
const rootHex = B.hex(root.slice().reverse());
const resp = (b, status = 200) => ({ ok: status === 200, status, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) });
const alice = new TextEncoder().encode("https://alice.btc.calendar.opentimestamps.org");
const calA = O.serialize({ msg: d, atts: [], ops: [{ op: "prepend", arg: B.unhex("bb"), next: { msg: O.apply({ op: "prepend", arg: B.unhex("bb") }, d), atts: [{ kind: O.PENDING, payload: Uint8Array.from([alice.length, ...alice]) }], ops: [] } }] });
const evil = new TextEncoder().encode("https://evil.example");
const calB = O.serialize({ msg: d, atts: [{ kind: O.PENDING, payload: Uint8Array.from([evil.length, ...evil]) }], ops: [] });
const calls = [], seenOpts = [];
const leb = (v) => { const o = []; do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 0x80; o.push(b); } while (v); return Uint8Array.from(o); };
const H = leb(950000);
const fetcher = async (url, o) => {
  calls.push(url); seenOpts.push(o);
  if (url.endsWith("/digest")) return url.startsWith("https://a.") ? resp(calA) : url.startsWith("https://b.") ? resp(calB) : resp(new Uint8Array(), 500);
  if (url.includes("/timestamp/")) {
    const at = O.apply({ op: "prepend", arg: B.unhex("bb") }, d);
    const sub = { msg: at, atts: [], ops: [{ op: "sha256", next: { msg: sha256(at), atts: [{ kind: O.BITCOIN, payload: H }], ops: [] } }] };
    return resp(O.serialize(sub));
  }
  return resp(new Uint8Array(), 404);
};
const st = await O.stamp(d, { fetcher });
ok(st.calendars === 1 && O.pending(st.tree) === 1, "a calendar answer naming an unknown calendar is refused, the honest one is kept");
ok(seenOpts.every((x) => x.redirect === "error"), "calendar requests never follow redirects");
const changed = await O.upgrade(st.tree, { fetcher });
ok(changed === 1 && calls.some((u) => u.startsWith("https://alice.btc.calendar.opentimestamps.org/timestamp/")) && !calls.some((u) => u.startsWith("https://evil.example")), "upgrade asks the real calendar behind the pool, never an unknown URL a calendar names");
const anchorRoot = B.hex(sha256(O.apply({ op: "prepend", arg: B.unhex("bb") }, d)).reverse());
const good = await O.verify(st.tree, async (hgt) => ({ root: hgt === 950000 ? anchorRoot : "00".repeat(32), time: 1, hash: "ab".repeat(32) }));
ok(good && good.height === 950000, "a timestamp whose path reaches the block's merkle root verifies");
const liar = await O.verify(st.tree, async () => ({ root: "11".repeat(32), time: 1, hash: "ab".repeat(32) }));
ok(liar === null, "a calendar's claimed block that does not match the real block is not trusted");
const pend = (u) => ({ kind: O.PENDING, payload: Uint8Array.from([u.length, ...u]) });
const chainOf = (msg, n, end) => { const root = { msg, atts: [], ops: [] }; let cur = root; for (let i = 0; i < n; i++) { const op = { op: "append", arg: Uint8Array.of(i & 255) }; const nx = { msg: O.apply(op, cur.msg), atts: [], ops: [] }; cur.ops.push({ ...op, next: nx }); cur = nx; } cur.atts.push(end); return root; };
const only = (bytes) => async (url) => url.endsWith("/digest") ? resp(bytes) : resp(new Uint8Array(), 404);
ok(await O.stamp(d, { fetcher: only(O.serialize(chainOf(d, 40, pend(alice)))) }).catch(() => null) === null, "a calendar answer with a long chain is refused");
const bomb = O.serialize({ msg: d, atts: [pend(alice), pend(alice)], ops: [] });
ok(await O.stamp(d, { fetcher: only(bomb) }).catch(() => null) === null, "a calendar answer with several attestations is refused");
const anch = O.serialize(chainOf(d, 2, { kind: O.BITCOIN, payload: H }));
ok(await O.stamp(d, { fetcher: only(anch) }).catch(() => null) === null, "a first answer that already claims a block is refused");
const huge = { ok: true, status: 200, headers: { get: () => "999999999" }, arrayBuffer: async () => { throw new Error("read"); } };
ok(await O.stamp(d, { fetcher: async () => huge }).catch((x) => x.message) !== null && (await O.stamp(d, { fetcher: async () => huge }).catch((x) => x.message)).includes("calendar"), "an oversized answer is refused before it is read");
const multi = { msg: d, atts: [], ops: [{ op: "prepend", arg: B.unhex("bb"), next: { msg: O.apply({ op: "prepend", arg: B.unhex("bb") }, d), atts: [pend(alice)], ops: [] } }] };
const twoAnchors = async (url) => {
  if (url.endsWith("/digest")) return resp(O.serialize(multi));
  const at = O.apply({ op: "prepend", arg: B.unhex("bb") }, d);
  return resp(O.serialize({ msg: at, atts: [{ kind: O.BITCOIN, payload: H }, { kind: O.BITCOIN, payload: leb(950001) }], ops: [] }));
};
const st2 = await O.stamp(d, { fetcher: twoAnchors });
ok(await O.upgrade(st2.tree, { fetcher: twoAnchors }) === 0 && O.pending(st2.tree) === 1, "an upgrade answer with more than one anchor is refused and the seal stays pending");
const low = async (url) => url.endsWith("/digest") ? resp(O.serialize(multi)) : resp(O.serialize({ msg: O.apply({ op: "prepend", arg: B.unhex("bb") }, d), atts: [{ kind: O.BITCOIN, payload: Uint8Array.of(100) }], ops: [] }));
const st3 = await O.stamp(d, { fetcher: low });
ok(await O.upgrade(st3.tree, { fetcher: low }) === 0, "an anchor in a block older than the seal could be is refused");
let zero = false; try { O.parse(Uint8Array.of(0xf0, 0x00, 0x08), d); } catch { zero = true; }
ok(zero, "an empty append argument is refused, as standard ots tools do");
const down = await O.stamp(d, { fetcher: async () => resp(new Uint8Array(), 500) }).catch((x) => x);
ok(down instanceof Error, "no calendar reachable is an error, not a silent seal");

console.log("seal records");
const rec = await S.seal(priv, "main", { fetcher });
ok(rec.address === addr && rec.record.c === B.hex(p.commitment) && rec.record.height === null, "a seal stamps the PACT commitment");
const conf = await S.confirm(rec.record, async (hgt) => {
  const t = S.treeOf(rec.record); return { root: "22".repeat(32), time: 1, hash: "ab".repeat(32) };
}, { fetcher });
ok(conf.height === null && conf.tried > 0, "a seal is not marked anchored when the block does not match");
const kit = S.kitEntry(priv, "main", rec.record, true);
ok(kit.address === addr && kit.message === p.message && Buffer.from(kit.bip322_full_signature, "base64").length === p.proof.length, "a recovery kit entry carries message, proof and timestamp file");
const quiet = S.kitEntry(priv, "main", rec.record);
ok(quiet.bip322_full_signature === null && !JSON.stringify(quiet).includes(B.hex(B.compressed(priv))), "the everyday kit leaves out the signature, so it never shows a public key");
let mism = false; try { S.kitEntry(priv, "main", { ...rec.record, c: "00".repeat(32) }); } catch { mism = true; }
ok(mism, "a stored seal that does not match the key is refused in the kit");
const clean = S.cleanSeals({ [addr]: rec.record, x: { c: "zz", t: "", at: 1 }, y: null });
ok(Object.keys(clean).length === 1, "malformed stored seals are dropped");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
