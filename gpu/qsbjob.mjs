import { writeFileSync, readFileSync } from "node:fs";
import * as Q from "../web/lib/qsb.js";
import * as V from "../web/lib/qsbsolve.js";
import * as QV from "../web/lib/quantum.js";
import { nonceTable, pinParams } from "../web/lib/qsbgpu.js";
import { sha256 } from "../web/lib/sha256.js";

const [cmd, dir, file] = process.argv.slice(2);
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
    } else if (p[0] === "HIT" && hitAll < 200) {
      const n = Number(p[1]) * 2 ** 32 + Number(p[2]), c = Number(p[3]);
      hitAll++;
      const t = tries(n)[c];
      if (t && (Q.isStrictDer(t.h) || (t.h[0] & 0xf0) === 0x30)) hitOk++;
    }
  }
  console.log(`debug hashes matching the CPU reference: ${dbgOk}/${dbgAll}; hits confirmed: ${hitOk}/${hitAll}`);
  process.exit(dbgOk === dbgAll && hitOk === hitAll ? 0 : 1);
} else {
  console.log("usage: node gpu/qsbjob.mjs export <dir> | verify <dir> <gpu-output.txt>");
  process.exit(2);
}
