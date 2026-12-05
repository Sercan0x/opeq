import { writeFileSync, readFileSync } from "node:fs";
import * as Q from "../web/lib/qsb.js";
import * as V from "../web/lib/qsbsolve.js";
import * as QV from "../web/lib/quantum.js";
import { nonceTable, pinParams, roundJob, unrank } from "../web/lib/qsbgpu.js";
import { sha256 } from "../web/lib/sha256.js";

const [cmd, dir, file] = process.argv.slice(2);
const easyRun = process.argv.includes("easy");
const real = (t) => t && (easyRun ? (t.h[0] & 0xf0) === 0x30 : Q.isStrictDer(t.h) && V.usable(t.h));
const hex = (b) => Buffer.from(b).toString("hex");
const b = Q.build(sha256(new TextEncoder().encode("opeq quantum gpu test")));
const step = { slice: 50000n, next: 900000n, hot: Uint8Array.of(0, 20, ...new Uint8Array(20).fill(3)) };
const tx = QV.template({ txid: "cd".repeat(32), vout: 0 }, step, b.script);

if (cmd === "export") {
  const nt = nonceTable(b.nonceSigs[0]);
  const prm = pinParams(b, tx, 0);
  prm[45] = nt.count;
  const job = new Uint32Array(48 + 16448);
  job.set(prm, 0);
  job.set(nt.table, 48);
  writeFileSync(`${dir}/job.bin`, Buffer.from(job.buffer));
  console.log(`wrote ${dir}/job.bin: ${nt.count} recovery keys per try, test vault, test transaction`);
} else if (cmd === "verify") {
  const lines = readFileSync(file, "utf8").split("\n");
  let dbgOk = 0, dbgAll = 0, hitOk = 0, hitAll = 0;
  const cache = new Map();
  const tries = (n) => { if (!cache.has(n)) cache.set(n, V.pinTries(b, V.nonceVary(tx, n), 0)); return cache.get(n); };
  for (const line of lines) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "DBG") {
      const n = Number(p[1]), c = Number(p[2]);
      const t = tries(n)[c];
      if (!t) continue;
      dbgAll++;
      const words = p.slice(3).map((w) => parseInt(w, 16));
      const bytes = Buffer.alloc(20); words.forEach((w, k) => bytes.writeUInt32LE(w >>> 0, 4 * k));
      if (bytes.toString("hex") === hex(t.h)) dbgOk++;
    } else if (p[0] === "HIT") {
      const n = BigInt(p[1]) * 2n ** 32n + BigInt(p[2]), c = Number(p[3]);
      if (n > BigInt(Number.MAX_SAFE_INTEGER)) continue;
      hitAll++;
      const t = tries(Number(n))[c];
      if (real(t)) hitOk++;
    }
  }
  console.log(`debug hashes matching the CPU reference: ${dbgOk}/${dbgAll}; hits confirmed: ${hitOk}/${hitAll}`);
  process.exit(dbgOk === dbgAll && hitOk === hitAll && dbgAll + hitAll > 0 ? 0 : 1);
} else if (cmd === "export-round") {
  const r = Number(file || 0);
  const job = roundJob(b, tx, 0, r);
  const nt = nonceTable(b.nonceSigs[1 + r]);
  const hdr = new Uint32Array(16);
  hdr.set([0x51534252, job.n, job.k, nt.count, job.head.length, job.rest.length, job.total, 0]);
  hdr.set(job.midstate, 8);
  const chunks = new Uint8Array(job.n * 10); job.chunks.forEach((c, i) => chunks.set(c, i * 10));
  const parts = [Buffer.from(hdr.buffer), Buffer.from(nt.table.buffer), Buffer.from(job.head), Buffer.from(chunks), Buffer.from(job.rest)];
  writeFileSync(`${dir}/round${r}.bin`, Buffer.concat(parts));
  console.log(`wrote ${dir}/round${r}.bin: round ${r + 1}, ${job.space} subsets, ${nt.count} recovery keys per subset`);
} else if (cmd === "verify-round") {
  const r = Number(process.argv[5] || 0);
  const lines = readFileSync(file, "utf8").split("\n");
  let dbgOk = 0, dbgAll = 0, hitOk = 0, hitAll = 0;
  const cache = new Map();
  const tries = (rank) => { const key = String(rank); if (!cache.has(key)) cache.set(key, V.roundTries(b, tx, 0, r, unrank(BigInt(rank), 150, 9).map((pos) => 149 - pos))); return cache.get(key); };
  for (const line of lines) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "RDBG") {
      const t = tries(p[1])[Number(p[2])];
      if (!t) continue;
      dbgAll++;
      const bytes = Buffer.alloc(20); p.slice(3).forEach((w, k) => bytes.writeUInt32LE(parseInt(w, 16) >>> 0, 4 * k));
      if (bytes.toString("hex") === hex(t.h)) dbgOk++;
    } else if (p[0] === "RHIT") {
      hitAll++;
      const t = tries(p[1])[Number(p[2])];
      if (real(t)) hitOk++;
    }
  }
  console.log(`round ${r + 1}: debug hashes matching the CPU reference: ${dbgOk}/${dbgAll}; hits confirmed: ${hitOk}/${hitAll}`);
  process.exit(dbgOk === dbgAll && hitOk === hitAll && dbgAll + hitAll > 0 ? 0 : 1);
} else {
  console.log("usage: node gpu/qsbjob.mjs export <dir> | verify <dir> <out.txt> | export-round <dir> <round 0|1> | verify-round <dir> <out.txt> <round 0|1>");
  process.exit(2);
}
