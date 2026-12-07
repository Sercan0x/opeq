import { sha256 } from "./sha256.js";
import { sha1 } from "./sha1.js";
import { ripemd160 } from "./bitcoin.js";
import { legacySighash, segwitSighash, findAndDelete, scriptOps, OP_CODESEPARATOR } from "./legacy.js";
import { parsePubkey, parseDerLax, verifyDigest, big, N } from "./ecverify.js";

export const F = {
  P2SH: 1 << 0, STRICTENC: 1 << 1, DERSIG: 1 << 2, LOW_S: 1 << 3, NULLDUMMY: 1 << 4, SIGPUSHONLY: 1 << 5,
  MINIMALDATA: 1 << 6, DISCOURAGE_UPGRADABLE_NOPS: 1 << 7, CLEANSTACK: 1 << 8, CHECKLOCKTIMEVERIFY: 1 << 9,
  CHECKSEQUENCEVERIFY: 1 << 10, WITNESS: 1 << 11, DISCOURAGE_UPGRADABLE_WITNESS_PROGRAM: 1 << 12, MINIMALIF: 1 << 13,
  NULLFAIL: 1 << 14, WITNESS_PUBKEYTYPE: 1 << 15, CONST_SCRIPTCODE: 1 << 16, TAPROOT: 1 << 17,
};
export const CONSENSUS = F.P2SH | F.DERSIG | F.NULLDUMMY | F.CHECKLOCKTIMEVERIFY | F.CHECKSEQUENCEVERIFY | F.WITNESS | F.TAPROOT;

class ScriptError extends Error { constructor(code) { super(code); this.code = code; } }
const fail = (code) => { throw new ScriptError(code); };

const MAX_PUSH = 520, MAX_OPS = 201, MAX_STACK = 1000, MAX_SCRIPT = 10000, MAX_KEYS = 20;
const DISABLED = new Set([0x7e, 0x7f, 0x80, 0x81, 0x83, 0x84, 0x85, 0x86, 0x8d, 0x8e, 0x95, 0x96, 0x97, 0x98, 0x99]);
const LOCKTIME_THRESHOLD = 500000000;
const SEQ_FINAL = 0xffffffff, SEQ_DISABLE = 2 ** 31, SEQ_TYPE = 1 << 22, SEQ_MASK = 0x0000ffff;

export function numDecode(v, minimal, maxLen = 4) {
  if (v.length > maxLen) fail("SCRIPTNUM");
  if (minimal && v.length > 0 && (v[v.length - 1] & 0x7f) === 0 && (v.length <= 1 || (v[v.length - 2] & 0x80) === 0)) fail("SCRIPTNUM");
  if (!v.length) return 0n;
  let r = 0n;
  for (let i = v.length - 1; i >= 0; i--) r = (r << 8n) | BigInt(i === v.length - 1 ? v[i] & 0x7f : v[i]);
  return v[v.length - 1] & 0x80 ? -r : r;
}
export function numEncode(n) {
  if (n === 0n) return new Uint8Array(0);
  const neg = n < 0n;
  let a = neg ? -n : n;
  const out = [];
  while (a > 0n) { out.push(Number(a & 255n)); a >>= 8n; }
  if (out[out.length - 1] & 0x80) out.push(neg ? 0x80 : 0);
  else if (neg) out[out.length - 1] |= 0x80;
  return Uint8Array.from(out);
}
const toBool = (v) => { for (let i = 0; i < v.length; i++) if (v[i] !== 0) return !(i === v.length - 1 && v[i] === 0x80); return false; };
const TRUE = Uint8Array.of(1), FALSE = new Uint8Array(0);
const eqBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function minimalPush(data, op) {
  if (data.length === 0) return op === 0x00;
  if (data.length === 1 && data[0] >= 1 && data[0] <= 16) return false;
  if (data.length === 1 && data[0] === 0x81) return false;
  if (data.length <= 75) return op === data.length;
  if (data.length <= 255) return op === 76;
  if (data.length <= 65535) return op === 77;
  return true;
}

function isDerStrict(sig) {
  if (sig.length < 9 || sig.length > 73) return false;
  if (sig[0] !== 0x30 || sig[1] !== sig.length - 3) return false;
  const lenR = sig[3];
  if (5 + lenR >= sig.length) return false;
  const lenS = sig[5 + lenR];
  if (lenR + lenS + 7 !== sig.length) return false;
  if (sig[2] !== 0x02 || lenR === 0 || (sig[4] & 0x80)) return false;
  if (lenR > 1 && sig[4] === 0 && !(sig[5] & 0x80)) return false;
  if (sig[lenR + 4] !== 0x02 || lenS === 0 || (sig[lenR + 6] & 0x80)) return false;
  if (lenS > 1 && sig[lenR + 6] === 0 && !(sig[lenR + 7] & 0x80)) return false;
  return true;
}
function isLowS(sig) {
  const rs = parseDerLax(sig.subarray(0, sig.length - 1));
  return !!rs && rs.s <= N / 2n;
}
function checkSigEncoding(sig, flags) {
  if (!sig.length) return;
  if ((flags & (F.DERSIG | F.LOW_S | F.STRICTENC)) && !isDerStrict(sig)) fail("SIG_DER");
  if ((flags & F.LOW_S) && !isLowS(sig)) fail("SIG_HIGH_S");
  if (flags & F.STRICTENC) { const t = sig[sig.length - 1] & ~0x80; if (t < 1 || t > 3) fail("SIG_HASHTYPE"); }
}
function checkPubKeyEncoding(pub, flags) {
  if (flags & F.STRICTENC) {
    const ok = (pub.length === 33 && (pub[0] === 2 || pub[0] === 3)) || (pub.length === 65 && pub[0] === 4);
    if (!ok) fail("PUBKEYTYPE");
  }
}

function witnessKey(pub, flags, ctx) {
  if (ctx.sigversion === 1 && (flags & F.WITNESS_PUBKEYTYPE) && !(pub.length === 33 && (pub[0] === 2 || pub[0] === 3))) fail("WITNESS_PUBKEYTYPE");
}

export function checkSig(sig, pub, scriptCode, ctx) {
  if (!sig.length) return false;
  if (ctx.accept && ctx.accept(sig, pub)) return true;
  const hashType = sig[sig.length - 1];
  const Q = parsePubkey(pub);
  if (!Q) return false;
  const rs = parseDerLax(sig.subarray(0, sig.length - 1));
  if (!rs) return false;
  const z = big(ctx.sigversion === 1 ? segwitSighash(ctx.tx, ctx.index, scriptCode, ctx.amount, hashType) : legacySighash(ctx.tx, ctx.index, scriptCode, hashType));
  return verifyDigest(z, rs, Q);
}

function checkLockTime(n, ctx) {
  const tl = ctx.tx.locktime;
  if (!((tl < LOCKTIME_THRESHOLD && n < LOCKTIME_THRESHOLD) || (tl >= LOCKTIME_THRESHOLD && n >= LOCKTIME_THRESHOLD))) return false;
  if (n > tl) return false;
  if (ctx.tx.ins[ctx.index].sequence === SEQ_FINAL) return false;
  return true;
}
function checkSequence(n, ctx) {
  const ts = ctx.tx.ins[ctx.index].sequence;
  if (ctx.tx.version < 2) return false;
  if (ts & SEQ_DISABLE) return false;
  const mask = SEQ_TYPE | SEQ_MASK;
  const a = ts & mask, b = n & mask;
  if (!((a < SEQ_TYPE && b < SEQ_TYPE) || (a >= SEQ_TYPE && b >= SEQ_TYPE))) return false;
  if (b > a) return false;
  return true;
}

export function evalScript(stack, script, flags, ctx, trace) {
  if (script.length > MAX_SCRIPT) fail("SCRIPT_SIZE");
  const { ops, bad } = scriptOps(script);
  const alt = [], vfExec = [];
  let opCount = 0, codeHash = 0;
  const minimal = (flags & F.MINIMALDATA) !== 0;
  const top = (i) => { if (stack.length < -i) fail("INVALID_STACK_OPERATION"); return stack[stack.length + i]; };
  const pop = () => { if (!stack.length) fail("INVALID_STACK_OPERATION"); return stack.pop(); };
  const num = (i, maxLen = 4) => numDecode(top(i), minimal, maxLen);
  for (let pc = 0; pc < ops.length; pc++) {
    const { op, data, start } = ops[pc];
    const exec = vfExec.every(Boolean);
    if (data && data.length > MAX_PUSH) fail("PUSH_SIZE");
    if (op > 0x60 && ++opCount > MAX_OPS) fail("OP_COUNT");
    if (DISABLED.has(op)) fail("DISABLED_OPCODE");
    if (op === OP_CODESEPARATOR && (flags & F.CONST_SCRIPTCODE) && ctx.sigversion !== 1) fail("OP_CODESEPARATOR");
    if (exec && op <= 0x4e) {
      if (minimal && !minimalPush(data, op)) fail("MINIMALDATA");
      stack.push(data.slice());
    } else if (exec || (op >= 0x63 && op <= 0x68)) {
      switch (op) {
        case 0x4f: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: case 0x57: case 0x58:
        case 0x59: case 0x5a: case 0x5b: case 0x5c: case 0x5d: case 0x5e: case 0x5f: case 0x60:
          stack.push(numEncode(BigInt(op - 0x50))); break;
        case 0x61: break;
        case 0xb0: case 0xb3: case 0xb4: case 0xb5: case 0xb6: case 0xb7: case 0xb8: case 0xb9:
          if (flags & F.DISCOURAGE_UPGRADABLE_NOPS) fail("DISCOURAGE_UPGRADABLE_NOPS");
          break;
        case 0xb1: {
          if (!(flags & F.CHECKLOCKTIMEVERIFY)) { if (flags & F.DISCOURAGE_UPGRADABLE_NOPS) fail("DISCOURAGE_UPGRADABLE_NOPS"); break; }
          const n = num(-1, 5);
          if (n < 0n) fail("NEGATIVE_LOCKTIME");
          if (!checkLockTime(Number(n), ctx)) fail("UNSATISFIED_LOCKTIME");
          break;
        }
        case 0xb2: {
          if (!(flags & F.CHECKSEQUENCEVERIFY)) { if (flags & F.DISCOURAGE_UPGRADABLE_NOPS) fail("DISCOURAGE_UPGRADABLE_NOPS"); break; }
          const n = num(-1, 5);
          if (n < 0n) fail("NEGATIVE_LOCKTIME");
          if (n & (1n << 31n)) break;
          if (!checkSequence(Number(n & 0x40ffffn), ctx)) fail("UNSATISFIED_LOCKTIME");
          break;
        }
        case 0x63: case 0x64: {
          let v = false;
          if (exec) {
            if (!stack.length) fail("INVALID_STACK_OPERATION");
            v = toBool(top(-1));
            if (op === 0x64) v = !v;
            pop();
          }
          vfExec.push(v);
          break;
        }
        case 0x67: if (!vfExec.length) fail("UNBALANCED_CONDITIONAL"); vfExec[vfExec.length - 1] = !vfExec[vfExec.length - 1]; break;
        case 0x68: if (!vfExec.length) fail("UNBALANCED_CONDITIONAL"); vfExec.pop(); break;
        case 0x69: if (!toBool(top(-1))) fail("VERIFY"); pop(); break;
        case 0x6a: fail("OP_RETURN"); break;
        case 0x6b: alt.push(pop()); break;
        case 0x6c: if (!alt.length) fail("INVALID_ALTSTACK_OPERATION"); stack.push(alt.pop()); break;
        case 0x6d: top(-2); pop(); pop(); break;
        case 0x6e: { const a = top(-2), b = top(-1); stack.push(a, b); break; }
        case 0x6f: { const a = top(-3), b = top(-2), c = top(-1); stack.push(a, b, c); break; }
        case 0x70: { const a = top(-4), b = top(-3); stack.push(a, b); break; }
        case 0x71: { top(-6); const a = stack.splice(stack.length - 6, 2); stack.push(...a); break; }
        case 0x72: { top(-4); const a = stack.splice(stack.length - 4, 2); stack.push(...a); break; }
        case 0x73: { const v = top(-1); if (toBool(v)) stack.push(v); break; }
        case 0x74: stack.push(numEncode(BigInt(stack.length))); break;
        case 0x75: pop(); break;
        case 0x76: stack.push(top(-1)); break;
        case 0x77: top(-2); stack.splice(stack.length - 2, 1); break;
        case 0x78: stack.push(top(-2)); break;
        case 0x79: case 0x7a: {
          const n = num(-1);
          pop();
          if (n < 0n || n >= BigInt(stack.length)) fail("INVALID_STACK_OPERATION");
          const v = stack[stack.length - 1 - Number(n)];
          if (op === 0x7a) stack.splice(stack.length - 1 - Number(n), 1);
          stack.push(v);
          break;
        }
        case 0x7b: { top(-3); const a = stack.splice(stack.length - 3, 1); stack.push(...a); break; }
        case 0x7c: { top(-2); const a = stack.splice(stack.length - 2, 1); stack.push(...a); break; }
        case 0x7d: { const b = top(-1); top(-2); stack.splice(stack.length - 2, 0, b); break; }
        case 0x82: stack.push(numEncode(BigInt(top(-1).length))); break;
        case 0x87: case 0x88: {
          const b = top(-1), a = top(-2);
          const eq = eqBytes(a, b);
          pop(); pop();
          stack.push(eq ? TRUE : FALSE);
          if (op === 0x88) { if (!eq) fail("EQUALVERIFY"); pop(); }
          break;
        }
        case 0x8b: case 0x8c: case 0x8f: case 0x90: case 0x91: case 0x92: {
          let n = num(-1);
          if (op === 0x8b) n += 1n; else if (op === 0x8c) n -= 1n; else if (op === 0x8f) n = -n;
          else if (op === 0x90) n = n < 0n ? -n : n; else if (op === 0x91) n = n === 0n ? 1n : 0n; else n = n !== 0n ? 1n : 0n;
          pop(); stack.push(numEncode(n)); break;
        }
        case 0x93: case 0x94: case 0x9a: case 0x9b: case 0x9c: case 0x9d: case 0x9e: case 0x9f: case 0xa0: case 0xa1: case 0xa2: case 0xa3: case 0xa4: {
          const a = num(-2), b = num(-1);
          let n;
          switch (op) {
            case 0x93: n = a + b; break; case 0x94: n = a - b; break;
            case 0x9a: n = BigInt(a !== 0n && b !== 0n); break; case 0x9b: n = BigInt(a !== 0n || b !== 0n); break;
            case 0x9c: case 0x9d: n = BigInt(a === b); break; case 0x9e: n = BigInt(a !== b); break;
            case 0x9f: n = BigInt(a < b); break; case 0xa0: n = BigInt(a > b); break;
            case 0xa1: n = BigInt(a <= b); break; case 0xa2: n = BigInt(a >= b); break;
            case 0xa3: n = a < b ? a : b; break; default: n = a > b ? a : b;
          }
          pop(); pop(); stack.push(numEncode(n));
          if (op === 0x9d) { if (!toBool(top(-1))) fail("NUMEQUALVERIFY"); pop(); }
          break;
        }
        case 0xa5: { const x = num(-3), lo = num(-2), hi = num(-1); pop(); pop(); pop(); stack.push(lo <= x && x < hi ? TRUE : FALSE); break; }
        case 0xa6: case 0xa7: case 0xa8: case 0xa9: case 0xaa: {
          const v = pop();
          stack.push(op === 0xa6 ? ripemd160(v) : op === 0xa7 ? sha1(v) : op === 0xa8 ? sha256(v) : op === 0xa9 ? ripemd160(sha256(v)) : sha256(sha256(v)));
          break;
        }
        case 0xab: codeHash = pc + 1; break;
        case 0xac: case 0xad: {
          const pub = top(-1), sig = top(-2);
          let code = script.subarray(ops[codeHash] ? ops[codeHash].start : script.length);
          if (ctx.sigversion !== 1) {
            const del = findAndDelete(code, pushOf(sig));
            if (del.count && (flags & F.CONST_SCRIPTCODE)) fail("SIG_FINDANDDELETE");
            code = del.script;
          }
          checkSigEncoding(sig, flags);
          checkPubKeyEncoding(pub, flags);
          witnessKey(pub, flags, ctx);
          const ok = checkSig(sig, pub, code, ctx);
          if (!ok && (flags & F.NULLFAIL) && sig.length) fail("NULLFAIL");
          pop(); pop();
          stack.push(ok ? TRUE : FALSE);
          if (trace) trace({ op: "checksig", ok, sig, pub, code });
          if (op === 0xad) { if (!ok) fail("CHECKSIGVERIFY"); pop(); }
          break;
        }
        case 0xae: case 0xaf: {
          let i = 1;
          if (stack.length < i) fail("INVALID_STACK_OPERATION");
          const nKeys = Number(num(-i));
          if (nKeys < 0 || nKeys > MAX_KEYS) fail("PUBKEY_COUNT");
          opCount += nKeys;
          if (opCount > MAX_OPS) fail("OP_COUNT");
          let ikey = ++i;
          let ikey2 = nKeys + 2;
          i += nKeys;
          if (stack.length < i) fail("INVALID_STACK_OPERATION");
          const nSigsTotal = Number(num(-i));
          if (nSigsTotal < 0 || nSigsTotal > nKeys) fail("SIG_COUNT");
          let isig = ++i;
          i += nSigsTotal;
          if (stack.length < i) fail("INVALID_STACK_OPERATION");
          let code = script.subarray(ops[codeHash] ? ops[codeHash].start : script.length);
          for (let k = 0; k < nSigsTotal && ctx.sigversion !== 1; k++) {
            const del = findAndDelete(code, pushOf(top(-isig - k)));
            if (del.count && (flags & F.CONST_SCRIPTCODE)) fail("SIG_FINDANDDELETE");
            code = del.script;
          }
          let ok = true, nSigs = nSigsTotal, keysLeft = nKeys;
          while (ok && nSigs > 0) {
            const sig = top(-isig), pub = top(-ikey);
            checkSigEncoding(sig, flags);
            checkPubKeyEncoding(pub, flags);
            witnessKey(pub, flags, ctx);
            const good = checkSig(sig, pub, code, ctx);
            if (trace) trace({ op: "multisig-step", ok: good, sig, pub, code });
            if (good) { isig++; nSigs--; }
            ikey++; keysLeft--;
            if (nSigs > keysLeft) ok = false;
          }
          while (i-- > 1) {
            if (!ok && (flags & F.NULLFAIL) && !ikey2 && top(-1).length) fail("NULLFAIL");
            if (ikey2 > 0) ikey2--;
            pop();
          }
          if (stack.length < 1) fail("INVALID_STACK_OPERATION");
          if ((flags & F.NULLDUMMY) && top(-1).length) fail("SIG_NULLDUMMY");
          pop();
          stack.push(ok ? TRUE : FALSE);
          if (trace) trace({ op: "checkmultisig", ok });
          if (op === 0xaf) { if (!ok) fail("CHECKMULTISIGVERIFY"); pop(); }
          break;
        }
        default: fail("BAD_OPCODE");
      }
    }
    if (stack.length + alt.length > MAX_STACK) fail("STACK_SIZE");
  }
  if (bad) fail("BAD_OPCODE");
  if (vfExec.length) fail("UNBALANCED_CONDITIONAL");
  return stack;
}

export function pushOf(data) {
  const n = data.length;
  const head = n < 76 ? Uint8Array.of(n) : n < 256 ? Uint8Array.of(76, n) : n < 65536 ? Uint8Array.of(77, n & 255, n >> 8) : Uint8Array.of(78, n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24);
  const o = new Uint8Array(head.length + n);
  o.set(head); o.set(data, head.length);
  return o;
}

const isPushOnly = (script) => { const { ops, bad } = scriptOps(script); return !bad && ops.every((o) => o.op <= 0x60); };
const isP2SH = (s) => s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87;

function witnessProgram(spk) {
  if (spk.length < 4 || spk.length > 42) return null;
  const v = spk[0] === 0 ? 0 : spk[0] >= 0x51 && spk[0] <= 0x60 ? spk[0] - 0x50 : -1;
  if (v < 0 || spk[1] + 2 !== spk.length || spk[1] < 2 || spk[1] > 40) return null;
  return { version: v, program: spk.subarray(2) };
}

function runWitness({ version, program }, witness, flags, ctx, trace) {
  if (version !== 0) return;
  let script, stack;
  if (program.length === 32) {
    if (!witness.length) fail("WITNESS_PROGRAM_WITNESS_EMPTY");
    script = witness[witness.length - 1];
    if (!equalBytes(sha256(script), program)) fail("WITNESS_PROGRAM_MISMATCH");
    stack = witness.slice(0, -1).map((x) => x.slice());
  } else if (program.length === 20) {
    if (witness.length !== 2) fail("WITNESS_PROGRAM_MISMATCH");
    script = Uint8Array.from([0x76, 0xa9, 0x14, ...program, 0x88, 0xac]);
    stack = witness.map((x) => x.slice());
  } else fail("WITNESS_PROGRAM_WRONG_LENGTH");
  for (const item of stack) if (item.length > MAX_PUSH) fail("PUSH_SIZE");
  const wctx = { ...ctx, sigversion: 1 };
  evalScript(stack, script, flags, wctx, trace);
  if (stack.length !== 1) fail("CLEANSTACK");
  if (!toBool(stack[0])) fail("EVAL_FALSE");
}

const equalBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function verifyScript(scriptSig, scriptPubKey, flags, ctx, trace) {
  try {
    if ((flags & F.SIGPUSHONLY) && !isPushOnly(scriptSig)) fail("SIG_PUSHONLY");
    const stack = evalScript([], scriptSig, flags, ctx, trace);
    const copy = (flags & F.P2SH) ? stack.slice() : null;
    evalScript(stack, scriptPubKey, flags, ctx, trace);
    if (!stack.length || !toBool(stack[stack.length - 1])) fail("EVAL_FALSE");
    let final = stack;
    if ((flags & F.P2SH) && isP2SH(scriptPubKey)) {
      if (!isPushOnly(scriptSig)) fail("SIG_PUSHONLY");
      final = copy;
      const redeem = final.pop();
      evalScript(final, redeem, flags, ctx, trace);
      if (!final.length || !toBool(final[final.length - 1])) fail("EVAL_FALSE");
    }
    const witness = ctx.witness || [];
    let hadWitness = false;
    if (flags & F.WITNESS) {
      const prog = witnessProgram(scriptPubKey);
      if (prog) {
        hadWitness = true;
        if (scriptSig.length) fail("WITNESS_MALLEATED");
        runWitness(prog, witness, flags, ctx, trace);
        final = [TRUE];
      }
    }
    if ((flags & F.WITNESS) && !hadWitness && witness.length) fail("WITNESS_UNEXPECTED");
    if (flags & F.CLEANSTACK) { if (final.length !== 1) fail("CLEANSTACK"); }
    return { ok: true, error: "OK" };
  } catch (e) {
    if (e instanceof ScriptError) return { ok: false, error: e.code };
    throw e;
  }
}
