import * as Q4 from "./qv4.js";
import * as Q3 from "./qv3.js";
import * as QV from "./quantum.js";
import * as L from "./legacy.js";
import * as S from "./script.js";
import { unsignedTxid, outputScript, segwitEncode, NETWORKS } from "./bitcoin.js";
import { sha256 } from "./sha256.js";

export const KINDS = Object.freeze({
  "v4-88": Object.freeze({ scheme: "v4", level: 88, params: Q4.LEVELS[88] }),
  "v4-96": Object.freeze({ scheme: "v4", level: 96, params: Q4.LEVELS[96] }),
  "v4-test": Object.freeze({ scheme: "v4", level: 64, params: Q4.TEST_LEVEL }),
  "v4-unit": Object.freeze({ scheme: "v4", level: 49, params: Object.freeze({ D: [59, 59, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4, test: true }) }),
  "v4c-88": Object.freeze({ scheme: "v4", level: 88, params: Q4.CELL_LEVELS[88] }),
  "v4c-96": Object.freeze({ scheme: "v4", level: 96, params: Q4.CELL_LEVELS[96] }),
  "v4c-test": Object.freeze({ scheme: "v4", level: 64, params: Q4.CELL_TEST_LEVEL }),
  "v4c-unit": Object.freeze({ scheme: "v4", level: 49, params: Object.freeze({ D: [59, 59, 59, 59, 59, 59, 59, 59, 59], N: 79, pins: 4, test: true, cells: true }) }),
  "v3-124": Object.freeze({ scheme: "v3", level: 124, params: Q3.LEVELS[124] }),
  "v3-132": Object.freeze({ scheme: "v3", level: 132, params: Q3.LEVELS[132] }),
  "v3-140": Object.freeze({ scheme: "v3", level: 140, params: Q3.LEVELS[140] }),
  "v3-test": Object.freeze({ scheme: "v3", level: 64, params: Q3.TEST_LEVEL }),
});

export const V3_WITHDRAW_VBYTES = 1800;

const kindOf = (k) => { const x = KINDS[k]; if (!x) throw new Error("unknown vault kind"); return x; };
export const schemeOf = (kind) => kindOf(kind).scheme;
export const vaultFor = (master, index, kind) => (kindOf(kind).scheme === "v3" ? Q3 : Q4).build(QV.vaultSeed(master, index), kindOf(kind).params);
const lockScript = (b, kind) => (kindOf(kind).scheme === "v3" ? b.script : Q4.p2wsh(b));

export async function prepare(wallet, { master, firstIndex, kind, amount, tranches, feeRate, withdrawFeeRate }) {
  if (kindOf(kind).params.test && wallet.net === "main") throw new Error("test vaults are for the test network only");
  const hotRows = wallet.freshMany(0, tranches);
  const hotScripts = hotRows.map((r) => outputScript(r.address, wallet.net));
  const v3 = kindOf(kind).scheme === "v3";
  const planned = QV.plan({ total: amount, tranches, feeRate: withdrawFeeRate, hotScripts, withdrawVbytes: v3 ? V3_WITHDRAW_VBYTES : Q4.WITHDRAW_VBYTES });
  const outputs = planned.steps.map((s) => ({ value: s.amount, script: lockScript(vaultFor(master, firstIndex + s.k, kind), kind) }));
  const plan = await wallet.vaultPlan(outputs, feeRate, hotRows.map((r) => r.address));
  if (plan.inputs.some((i) => !/^(bc1q|tb1q|bcrt1q)/.test(i.address))) throw new Error("vault funding needs native SegWit coins");
  const txid = unsignedTxid(plan.inputs, plan.outputs);
  return {
    v: 1, kind, net: wallet.net, firstIndex, txid, created: Date.now(), status: "solving",
    fee: String(plan.fee), change: plan.change,
    steps: planned.steps.map((s) => ({ k: s.k, amount: String(s.amount), slice: String(s.slice), fee: String(s.fee), hot: hotRows[s.k].address, hotIndex: Number.isSafeInteger(hotRows[s.k].index) ? hotRows[s.k].index : null })),
    inputs: plan.inputs.map((i) => ({ txid: i.txid, vout: i.vout, value: String(i.value), address: i.address, branch: i.branch, index: i.index })),
    outputs: plan.outputs.map((o) => ({ value: String(o.value), script: L.hex(o.script) })),
    solved: {},
  };
}

export const idOf = (rec) => rec.id || rec.txid;
const indexOf = (rec, k) => (Number.isSafeInteger(rec.steps[k].index) ? rec.steps[k].index : rec.firstIndex + k);
const voutOf = (rec, k) => (Number.isSafeInteger(rec.steps[k].vout) ? rec.steps[k].vout : k);

export function template(rec, k) {
  const s = rec.steps[k];
  return { version: 2, locktime: 0, ins: [{ txid: L.unhex(rec.txid).reverse(), vout: voutOf(rec, k), scriptSig: new Uint8Array(0), sequence: 0, witness: [] }], outs: [{ value: BigInt(s.slice), script: outputScript(s.hot, rec.net) }] };
}

export const vaultAddress = (master, index, kind, net) => segwitEncode(NETWORKS[net].hrp, 0, Q4.p2wsh(vaultFor(master, index, kind)).subarray(2));

export const MIN_PART = 20000n;

export async function scanVaults(wallet, master, { kinds, gap = 20, max = 400, known = new Set(), onStep } = {}) {
  const list = (kinds || Object.keys(KINDS)).filter((k) => kindOf(k).scheme === "v4" && !(kindOf(k).params.test && wallet.net === "main") && (kinds || !k.endsWith("-unit")));
  const found = [], skipped = [], seen = new Set();
  let empty = 0, maxUsed = -1;
  for (let index = 0; index < max && empty < gap; index++) {
    let used = false;
    if (onStep) onStep(index);
    const looked = await Promise.all(list.map(async (kind) => { const address = vaultAddress(master, index, kind, wallet.net); return { kind, address, st: await wallet.api.address(address) }; }));
    for (const { kind, address, st } of looked) {
      if (!(st.funded > 0)) continue;
      used = true;
      maxUsed = Math.max(maxUsed, index);
      const got = await wallet.api.coins(address);
      const coins = got.coins.filter((c) => !known.has(`${c.txid}:${c.vout}`) && !seen.has(`${c.txid}:${c.vout}`));
      if (!coins.length) continue;
      if (st.spent > 0 || got.coins.length > 1) {
        skipped.push({ kind, index, address, value: coins.reduce((n, c) => n + BigInt(c.value), 0n), why: "this vault address was already spent from or holds more than one coin; taking out another coin would reveal more of its secrets" });
        coins.forEach((c) => seen.add(`${c.txid}:${c.vout}`));
        continue;
      }
      const c = coins[0];
      seen.add(`${c.txid}:${c.vout}`);
      if (BigInt(c.value) < MIN_PART) { skipped.push({ kind, index, address, value: BigInt(c.value), why: "too small to be worth solving" }); continue; }
      found.push({ kind, index, address, txid: c.txid, vout: c.vout, value: BigInt(c.value), confirmed: !!c.confirmed });
    }
    empty = used ? 0 : empty + 1;
  }
  return { found, skipped, maxUsed };
}

export async function findVaults(wallet, master, opts = {}) { return (await scanVaults(wallet, master, opts)).found; }

export async function verifyFound(wallet, master, part) {
  const raw = L.unhex(await wallet.api.txHex(part.txid));
  const tx = L.parseTx(raw);
  if (QV.txid(tx) !== part.txid) throw new Error("the coin server sent a transaction that does not match its id");
  const out = tx.outs[part.vout];
  const want = L.hex(Q4.p2wsh(vaultFor(master, part.index, part.kind)));
  if (!out || L.hex(out.script) !== want || out.value !== part.value) throw new Error("the coin server's answer does not match the transaction on chain");
  return true;
}

const REC_TAG = "OPEQ Quantum record v1";
async function recKey(master) {
  const raw = sha256(enc.encode(REC_TAG), master);
  try { return await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); } finally { raw.fill(0); }
}
const fixed = (rec) => JSON.stringify([rec.v, rec.id || null, rec.txid, rec.kind, rec.net, rec.firstIndex, !!rec.recovered, rec.change || null, rec.fee,
  rec.steps.map((s) => [s.k, s.index ?? null, s.vout ?? null, s.amount, s.slice, s.fee, s.hot, s.hotIndex ?? null]),
  rec.inputs == null ? null : rec.inputs.map((i) => [i.txid, i.vout, i.value, i.address, i.branch, i.index]), rec.outputs == null ? null : rec.outputs.map((o) => [o.value, o.script])]);
async function macOf(master, rec) { return L.hex(new Uint8Array(await crypto.subtle.sign("HMAC", await recKey(master), enc.encode(fixed(rec))))); }
export async function signRecord(master, rec) { rec.mac = await macOf(master, rec); return rec; }
export async function verifyRecord(master, rec) {
  if (!rec.mac) return false;
  if (rec.mac !== (await macOf(master, rec))) throw new Error("this vault record was changed outside the wallet; nothing was signed or sent");
  return true;
}

export function recovered(wallet, master, part, hot, feeRate, hotIndex = null) {
  const v3 = kindOf(part.kind).scheme === "v3";
  if (v3) throw new Error("only SegWit vaults can be found from the words for now");
  const fee = BigInt(Math.ceil(Q4.WITHDRAW_VBYTES * feeRate));
  const slice = part.value - fee;
  if (slice < 546n) throw new Error("this vault part is too small to pay its withdrawal fee");
  return {
    v: 1, id: `${part.txid}:${part.vout}`, kind: part.kind, net: wallet.net, firstIndex: part.index, txid: part.txid, created: Date.now(), status: "solving", recovered: true,
    fee: "0", change: null,
    steps: [{ k: 0, index: part.index, vout: part.vout, amount: String(part.value), slice: String(slice), fee: String(fee), hot, hotIndex }],
    inputs: [], outputs: [{ value: String(part.value), script: L.hex(lockScript(vaultFor(master, part.index, part.kind), part.kind)) }],
    solved: {},
  };
}

export function check(rec, master, k, tx) {
  const b = vaultFor(master, indexOf(rec, k), rec.kind), s = rec.steps[k];
  const v3 = kindOf(rec.kind).scheme === "v3";
  if (L.hex(lockScript(b, rec.kind)) !== rec.outputs[k].script) throw new Error("this vault does not belong to these words");
  const t = template(rec, k);
  const ok = tx.version === 2 && tx.ins.length === 1 && L.hex(tx.ins[0].txid) === L.hex(t.ins[0].txid) && tx.ins[0].vout === voutOf(rec, k) && tx.outs.length === 1 && tx.outs[0].value === t.outs[0].value && L.hex(tx.outs[0].script) === L.hex(t.outs[0].script);
  if (!ok) throw new Error(`withdrawal ${k + 1} does not pay the planned amount to the planned address`);
  if (!Number.isSafeInteger(tx.locktime) || tx.locktime < 500000000 || tx.locktime > 1700000000 || !(tx.ins[0].sequence & 0x80000000)) throw new Error(`withdrawal ${k + 1} carries a time lock it should not have`);
  if (v3) {
    if (tx.ins[0].witness && tx.ins[0].witness.length) throw new Error(`withdrawal ${k + 1} carries witness data it should not have`);
    const r = S.verifyScript(tx.ins[0].scriptSig, b.script, S.CONSENSUS & ~(S.F.WITNESS | S.F.TAPROOT), { tx, index: 0 });
    if (!r.ok) throw new Error(`withdrawal ${k + 1} fails Bitcoin's rules (${r.error})`);
    if (L.serializeLegacy(tx).length > V3_WITHDRAW_VBYTES) throw new Error(`withdrawal ${k + 1} is larger than its planned fee covers`);
    return true;
  }
  const flags = S.CONSENSUS | S.F.WITNESS_PUBKEYTYPE | S.F.NULLFAIL | S.F.STRICTENC | S.F.LOW_S | S.F.MINIMALDATA | S.F.CLEANSTACK;
  const r = S.verifyScript(new Uint8Array(0), Q4.p2wsh(b), flags, { tx, index: 0, amount: BigInt(s.amount), witness: tx.ins[0].witness });
  if (!r.ok) throw new Error(`withdrawal ${k + 1} fails Bitcoin's rules (${r.error})`);
  if (Q4.vbytes(tx) > Q4.WITHDRAW_VBYTES) throw new Error(`withdrawal ${k + 1} is larger than its planned fee covers`);
  return true;
}

export const hexOf = (tx) => L.hex(tx.ins.some((i) => i.witness && i.witness.length) ? L.serializeWitness(tx) : L.serializeLegacy(tx));

const PART_TAG = "OPEQ Quantum part v1";
const enc = new TextEncoder();
async function partKey(master) {
  const raw = sha256(enc.encode(PART_TAG), master);
  try { return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); } finally { raw.fill(0); }
}
const partAad = (rec, k) => enc.encode(`${PART_TAG}|${rec.id || rec.txid}|${k}`);

export async function sealPart(master, rec, k, hexTx) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: partAad(rec, k) }, await partKey(master), enc.encode(hexTx)));
  return { iv: L.hex(iv), data: L.hex(ct) };
}

export async function openPart(master, rec, k, part) {
  if (typeof part === "string") return part;
  if (!part || typeof part.iv !== "string" || typeof part.data !== "string") throw new Error(`withdrawal ${k + 1} is not solved yet`);
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: L.unhex(part.iv), additionalData: partAad(rec, k) }, await partKey(master), L.unhex(part.data))); }
  catch { throw new Error(`withdrawal ${k + 1} belongs to other words, or its record was changed`); }
}

export async function seal(rec, master) {
  const plain = {};
  for (const s of rec.steps) { if (!rec.solved[s.k]) throw new Error(`withdrawal ${s.k + 1} is not solved yet`); plain[s.k] = await openPart(master, rec, s.k, rec.solved[s.k]); }
  const chain = rec.steps.map((s) => {
    const hexTx = plain[s.k];
    if (!hexTx) throw new Error(`withdrawal ${s.k + 1} is not solved yet`);
    const tx = L.parseTx(L.unhex(hexTx));
    check(rec, master, s.k, tx);
    return { tx, txid: QV.txid(tx), hex: hexTx, step: { amount: BigInt(s.amount), slice: BigInt(s.slice), fee: BigInt(s.fee) }, fundingTxid: rec.txid, index: indexOf(rec, s.k) };
  });
  return QV.sealWithdrawals(master, chain, { network: rec.net, scheme: kindOf(rec.kind).scheme, kind: rec.kind });
}

export async function open(kit, master) { return QV.openWithdrawals(master, kit); }

export async function fundingPlan(wallet, rec) {
  const inputs = [];
  for (const i of rec.inputs) { const k = await wallet.key(i.branch, i.index); inputs.push({ txid: i.txid, vout: i.vout, value: BigInt(i.value), address: i.address, key: k.key }); }
  await wallet.checked(inputs);
  const outputs = rec.outputs.map((o) => ({ value: BigInt(o.value), script: L.unhex(o.script) }));
  if (unsignedTxid(inputs, outputs) !== rec.txid) throw new Error("the funding transaction no longer matches the solved withdrawals");
  if (outputs.length > rec.steps.length + 1 || (outputs.length === rec.steps.length + 1) !== !!rec.change) throw new Error("the funding transaction has outputs the vault did not plan; nothing was signed");
  if (rec.change) {
    if (L.hex(outputs[rec.steps.length].script) !== L.hex(outputScript(rec.change, rec.net)) || !wallet.ownScripts().has(L.hex(outputScript(rec.change, rec.net)))) throw new Error("the funding transaction's change does not go to this wallet; nothing was signed");
  }
  const feeNow = inputs.reduce((n, i) => n + i.value, 0n) - outputs.reduce((n, o) => n + o.value, 0n);
  if (feeNow !== BigInt(rec.fee)) throw new Error("the funding fee differs from the planned one; nothing was signed");
  const total = inputs.reduce((n, i) => n + i.value, 0n), out = outputs.reduce((n, o) => n + o.value, 0n);
  return { inputs, outputs, fee: total - out, send: outputs.slice(0, rec.steps.length).reduce((n, o) => n + o.value, 0n), change: rec.change, touched: [...new Set(inputs.map((i) => i.address))], total, rate: 0 };
}

export const reservedOutpoints = (records) => new Set(records.filter((r) => r.status === "solving" || r.status === "sealed").flatMap((r) => (Array.isArray(r.inputs) ? r.inputs : []).map((i) => `${i.txid}:${i.vout}`)));
