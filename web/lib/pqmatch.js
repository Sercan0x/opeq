import * as L from "./legacy.js";
import * as Q4 from "./qv4.js";
import * as Q3 from "./qv3.js";
import { sha256 } from "./sha256.js";

export const KNOWN = [
  { id: "pqsb-segwit-88", scheme: "v4", mod: Q4, params: Q4.LEVELS[88], name: "PQSB SegWit with pins", level: "88-bit", bits: 88, credit: "Espresso Systems' design at its published 88-bit parameters. OPEQ's Standard vaults use it." },
  { id: "pqsb-segwit-96", scheme: "v4", mod: Q4, params: Q4.LEVELS[96], name: "PQSB SegWit with pins", level: "96-bit", bits: 96, credit: "Espresso Systems' design. OPEQ's Strong vaults use it at 96 bits." },
  { id: "pqsb-segwit-test", scheme: "v4", mod: Q4, params: Q4.TEST_LEVEL, name: "PQSB SegWit with pins", level: "test level", bits: 64, credit: "Espresso Systems' design at OPEQ's test-network level." },
  { id: "pqsb-legacy-124", scheme: "v3", mod: Q3, params: Q3.LEVELS[124], name: "PQSB Legacy", level: "124-bit", bits: 124, credit: "Espresso Systems' design. OPEQ's Maximum vaults use it." },
  { id: "pqsb-legacy-132", scheme: "v3", mod: Q3, params: Q3.LEVELS[132], name: "PQSB Legacy", level: "132-bit", bits: 132, credit: "Espresso Systems' design. OPEQ's Maximum vaults use it." },
  { id: "pqsb-legacy-140", scheme: "v3", mod: Q3, params: Q3.LEVELS[140], name: "PQSB Legacy", level: "140-bit", bits: 140, credit: "Espresso Systems' design. OPEQ's Maximum vaults use it." },
  { id: "pqsb-legacy-test", scheme: "v3", mod: Q3, params: Q3.TEST_LEVEL, name: "PQSB Legacy", level: "test level", bits: 64, credit: "Espresso Systems' design at a test level." },
];

export function template(t) {
  if (t.ops) return t;
  const seed = (n) => sha256(new TextEncoder().encode(`opeq explorer template ${n}`));
  const a = L.scriptOps(t.mod.build(seed(1), t.params).script).ops, b = L.scriptOps(t.mod.build(seed(2), t.params).script).ops;
  t.ops = a.map((o, i) => ({ op: o.op, len: o.data ? o.data.length : -1, fixed: o.data && L.hex(o.data) === L.hex(b[i].data) ? L.hex(o.data) : null }));
  t.size = t.mod.build(seed(1), t.params).script.length;
  return t;
}

export function match(script, segwit) {
  const { ops, bad } = L.scriptOps(script);
  if (bad) return null;
  for (const t of KNOWN) {
    if ((t.scheme === "v4") !== !!segwit) continue;
    const ref = template(t).ops;
    if (ref.length !== ops.length) continue;
    let ok = true;
    for (let i = 0; i < ref.length && ok; i++) {
      const o = ops[i], r = ref[i];
      if (o.op !== r.op || (o.data ? o.data.length : -1) !== r.len) ok = false;
      else if (r.fixed !== null && L.hex(o.data) !== r.fixed) ok = false;
    }
    if (ok) return t;
  }
  return null;
}

export function looksLike(script) {
  const { ops, bad } = L.scriptOps(script);
  if (bad) return null;
  const count = (op) => ops.filter((o) => o.op === op).length;
  if (count(0xa6) >= 3 && count(0x7a) >= 40 && count(0xae) + count(0xaf) >= 2 && script.length >= 2000) return { id: "qsb-family", name: "QSB family", note: "Looks like StarkWare's QSB or Fireblocks' PQB: hash-to-signature puzzles with deleted dummy signatures." };
  if (count(0xab) >= 4 && count(0x82) >= 4) return { id: "pqsb-like", name: "PQSB-style script", note: "Has the shape of an Espresso PQSB script but does not match a known template." };
  return null;
}

export function spendKind(spk) {
  if (spk.length === 34 && spk[0] === 0 && spk[1] === 32) return "p2wsh";
  if (spk.length === 22 && spk[0] === 0 && spk[1] === 20) return "p2wpkh";
  if (spk.length === 34 && spk[0] === 0x51 && spk[1] === 32) return "p2tr";
  if (spk.length === 25 && spk[0] === 0x76 && spk[1] === 0xa9) return "p2pkh";
  if (spk.length === 23 && spk[0] === 0xa9 && spk[22] === 0x87) return "p2sh";
  if (spk.length > 200) return "bare";
  return "other";
}

const NAMES = { 0: "OP_0", 0x4f: "OP_1NEGATE", 0x61: "OP_NOP", 0x63: "OP_IF", 0x64: "OP_NOTIF", 0x67: "OP_ELSE", 0x68: "OP_ENDIF", 0x69: "OP_VERIFY", 0x6a: "OP_RETURN", 0x6b: "OP_TOALTSTACK", 0x6c: "OP_FROMALTSTACK", 0x6d: "OP_2DROP", 0x6e: "OP_2DUP", 0x6f: "OP_3DUP", 0x70: "OP_2OVER", 0x71: "OP_2ROT", 0x72: "OP_2SWAP", 0x73: "OP_IFDUP", 0x74: "OP_DEPTH", 0x75: "OP_DROP", 0x76: "OP_DUP", 0x77: "OP_NIP", 0x78: "OP_OVER", 0x79: "OP_PICK", 0x7a: "OP_ROLL", 0x7b: "OP_ROT", 0x7c: "OP_SWAP", 0x7d: "OP_TUCK", 0x82: "OP_SIZE", 0x87: "OP_EQUAL", 0x88: "OP_EQUALVERIFY", 0x8b: "OP_1ADD", 0x8c: "OP_1SUB", 0x8f: "OP_NEGATE", 0x90: "OP_ABS", 0x91: "OP_NOT", 0x92: "OP_0NOTEQUAL", 0x93: "OP_ADD", 0x94: "OP_SUB", 0x9a: "OP_BOOLAND", 0x9b: "OP_BOOLOR", 0x9c: "OP_NUMEQUAL", 0x9d: "OP_NUMEQUALVERIFY", 0x9e: "OP_NUMNOTEQUAL", 0x9f: "OP_LESSTHAN", 0xa0: "OP_GREATERTHAN", 0xa1: "OP_LESSTHANOREQUAL", 0xa2: "OP_GREATERTHANOREQUAL", 0xa3: "OP_MIN", 0xa4: "OP_MAX", 0xa5: "OP_WITHIN", 0xa6: "OP_RIPEMD160", 0xa7: "OP_SHA1", 0xa8: "OP_SHA256", 0xa9: "OP_HASH160", 0xaa: "OP_HASH256", 0xab: "OP_CODESEPARATOR", 0xac: "OP_CHECKSIG", 0xad: "OP_CHECKSIGVERIFY", 0xae: "OP_CHECKMULTISIG", 0xaf: "OP_CHECKMULTISIGVERIFY", 0xb1: "OP_CHECKLOCKTIMEVERIFY", 0xb2: "OP_CHECKSEQUENCEVERIFY" };

export function opName(op) {
  if (op >= 0x51 && op <= 0x60) return `OP_${op - 0x50}`;
  if (op >= 1 && op <= 0x4e) return op <= 0x4b ? `PUSH ${op}` : op === 0x4c ? "OP_PUSHDATA1" : op === 0x4d ? "OP_PUSHDATA2" : "OP_PUSHDATA4";
  return NAMES[op] || `OP_UNKNOWN_${op.toString(16)}`;
}

const ROLE = {
  0xab: "code separator: starts a new signature context",
  0xac: "signature check",
  0xad: "signature check that must pass",
  0xae: "multi-signature check",
  0xaf: "multi-signature check that must pass",
  0x82: "measures the length of the item on top",
  0xa9: "hash: RIPEMD-160 of SHA-256",
  0xa6: "hash: RIPEMD-160",
  0x88: "the two items must be equal",
};

export function annotate(script, t) {
  const { ops } = L.scriptOps(script);
  const ref = t ? template(t).ops : null;
  const num = (o) => (o.op >= 0x51 && o.op <= 0x60 ? o.op - 0x50 : o.data && o.data.length === 1 ? o.data[0] : null);
  return ops.map((o, i) => {
    let role = ROLE[o.op] || "";
    if (o.data) {
      const variable = ref && ref[i] && ref[i].fixed === null;
      if (variable && o.data.length === 20) role = "the owner's commitment (a hash of a secret only the owner can open)";
      else if (variable && o.data.length === 33) role = "co-signing key, hidden until the spend";
      else if (o.data.length >= 8 && o.data.length <= 73 && o.data[0] === 0x30) role = "fixed signature from the design";
      else if (o.data.length === 33) role = "fixed public key from the design";
      else if (o.data.length === 20) role = "fixed 20-byte value";
      else role = "fixed value";
      if (i > 0 && ops[i - 1].op === 0x82 && ops[i + 1] && ops[i + 1].op === 0x88) role = `exact-length rule: the item must be ${num(o)} bytes`;
    } else if (o.op >= 0x51 && o.op <= 0x60 && i > 0 && ops[i - 1].op === 0x82 && ops[i + 1] && ops[i + 1].op === 0x88) role = `exact-length rule: the item must be ${o.op - 0x50} bytes`;
    return { offset: o.start, end: o.end, op: o.op, name: opName(o.op), data: o.data ? L.hex(o.data) : null, role };
  });
}

export const scriptHashOk = (witnessScript, spk) => L.hex(sha256(witnessScript)) === L.hex(spk.subarray(2));
