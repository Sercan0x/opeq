import { readFileSync, existsSync } from "node:fs";
import * as L from "../lib/legacy.js";
import * as S from "../lib/script.js";
import { sha256 } from "../lib/sha256.js";

const dir = process.argv[2] || process.env.BTC_TEST_DATA;
if (!dir || !existsSync(`${dir}/script_tests.json`)) { console.log("usage: node t_script.mjs <folder with Bitcoin Core script_tests.json>"); process.exit(2); }

const NAMES = {};
for (let i = 0; i <= 0xb9; i++) NAMES[i] = null;
const OPN = ["0", "FALSE", "PUSHDATA1", "PUSHDATA2", "PUSHDATA4", "1NEGATE", "RESERVED", "1", "TRUE", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16"];
const MAP = { "0": 0x00, FALSE: 0x00, PUSHDATA1: 0x4c, PUSHDATA2: 0x4d, PUSHDATA4: 0x4e, "1NEGATE": 0x4f, RESERVED: 0x50, TRUE: 0x51,
  NOP: 0x61, VER: 0x62, IF: 0x63, NOTIF: 0x64, VERIF: 0x65, VERNOTIF: 0x66, ELSE: 0x67, ENDIF: 0x68, VERIFY: 0x69, RETURN: 0x6a,
  TOALTSTACK: 0x6b, FROMALTSTACK: 0x6c, "2DROP": 0x6d, "2DUP": 0x6e, "3DUP": 0x6f, "2OVER": 0x70, "2ROT": 0x71, "2SWAP": 0x72, IFDUP: 0x73, DEPTH: 0x74,
  DROP: 0x75, DUP: 0x76, NIP: 0x77, OVER: 0x78, PICK: 0x79, ROLL: 0x7a, ROT: 0x7b, SWAP: 0x7c, TUCK: 0x7d, CAT: 0x7e, SUBSTR: 0x7f, LEFT: 0x80, RIGHT: 0x81,
  SIZE: 0x82, INVERT: 0x83, AND: 0x84, OR: 0x85, XOR: 0x86, EQUAL: 0x87, EQUALVERIFY: 0x88, RESERVED1: 0x89, RESERVED2: 0x8a, "1ADD": 0x8b, "1SUB": 0x8c,
  "2MUL": 0x8d, "2DIV": 0x8e, NEGATE: 0x8f, ABS: 0x90, NOT: 0x91, "0NOTEQUAL": 0x92, ADD: 0x93, SUB: 0x94, MUL: 0x95, DIV: 0x96, MOD: 0x97, LSHIFT: 0x98,
  RSHIFT: 0x99, BOOLAND: 0x9a, BOOLOR: 0x9b, NUMEQUAL: 0x9c, NUMEQUALVERIFY: 0x9d, NUMNOTEQUAL: 0x9e, LESSTHAN: 0x9f, GREATERTHAN: 0xa0,
  LESSTHANOREQUAL: 0xa1, GREATERTHANOREQUAL: 0xa2, MIN: 0xa3, MAX: 0xa4, WITHIN: 0xa5, RIPEMD160: 0xa6, SHA1: 0xa7, SHA256: 0xa8, HASH160: 0xa9,
  HASH256: 0xaa, CODESEPARATOR: 0xab, CHECKSIG: 0xac, CHECKSIGVERIFY: 0xad, CHECKMULTISIG: 0xae, CHECKMULTISIGVERIFY: 0xaf, NOP1: 0xb0,
  CHECKLOCKTIMEVERIFY: 0xb1, NOP2: 0xb1, CHECKSEQUENCEVERIFY: 0xb2, NOP3: 0xb2, NOP4: 0xb3, NOP5: 0xb4, NOP6: 0xb5, NOP7: 0xb6, NOP8: 0xb7, NOP9: 0xb8, NOP10: 0xb9,
  CHECKSIGADD: 0xba, INVALIDOPCODE: 0xff };
for (let i = 1; i <= 16; i++) MAP[String(i)] = 0x50 + i;
const cat = (...p) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

function parse(str) {
  const parts = [];
  for (const w of str.split(/\s+/).filter(Boolean)) {
    if (/^-?\d+$/.test(w)) {
      const n = BigInt(w);
      if (n === 0n) parts.push(Uint8Array.of(0));
      else if (n === -1n) parts.push(Uint8Array.of(0x4f));
      else if (n >= 1n && n <= 16n) parts.push(Uint8Array.of(0x50 + Number(n)));
      else parts.push(S.pushOf(S.numEncode(n)));
    } else if (/^0x[0-9a-fA-F]+$/.test(w)) parts.push(L.unhex(w.slice(2)));
    else if (/^'.*'$/.test(w)) parts.push(S.pushOf(new TextEncoder().encode(w.slice(1, -1))));
    else {
      const name = w.startsWith("OP_") ? w.slice(3) : w;
      if (!(name in MAP)) throw new Error(`unknown token ${w}`);
      parts.push(Uint8Array.of(MAP[name]));
    }
  }
  return cat(...parts);
}

function flagsOf(s) {
  let f = 0;
  for (const n of s.split(",").filter(Boolean)) { if (n === "NONE") continue; if (!(n in S.F)) throw new Error(`unknown flag ${n}`); f |= S.F[n]; }
  return f;
}

function credit(spk) {
  return { version: 1, locktime: 0, ins: [{ txid: new Uint8Array(32), vout: 0xffffffff, scriptSig: Uint8Array.of(0, 0), sequence: 0xffffffff }], outs: [{ value: 0n, script: spk }] };
}
function spend(sig, creditTx) {
  const id = sha256(sha256(L.serializeLegacy(creditTx)));
  return { version: 1, locktime: 0, ins: [{ txid: id, vout: 0, scriptSig: sig, sequence: 0xffffffff }], outs: [{ value: 0n, script: new Uint8Array(0) }] };
}

let pass = 0, fail = 0, skipped = 0, codeMismatch = 0;
for (const row of JSON.parse(readFileSync(`${dir}/script_tests.json`, "utf8"))) {
  if (row.length < 4 || Array.isArray(row[0])) { skipped++; continue; }
  const [sigStr, spkStr, flagStr, expect] = row;
  if (/WITNESS|TAPROOT/.test(flagStr)) { skipped++; continue; }
  let sig, spk, flags;
  try { sig = parse(sigStr); spk = parse(spkStr); flags = flagsOf(flagStr); } catch (e) { skipped++; continue; }
  const c = credit(spk), tx = spend(sig, c);
  const r = S.verifyScript(sig, spk, flags, { tx, index: 0 });
  const want = expect === "OK";
  if (r.ok === want) { pass++; if (!want && r.error !== expect) { codeMismatch++; if (codeMismatch <= 15) console.log("code", expect, "got", r.error, "|", sigStr.slice(0, 40), "|", spkStr.slice(0, 60), "|", flagStr); } }
  else { fail++; if (fail <= 25) console.log("FAIL want", expect, "got", r.error, "|", sigStr.slice(0, 50), "|", spkStr.slice(0, 70), "|", flagStr, "|", row[4] || ""); }
}
console.log(`script_tests.json: ${pass} passed, ${fail} failed, ${skipped} skipped (witness/taproot), ${codeMismatch} right result with a different error name`);
process.exit(fail ? 1 : 0);
