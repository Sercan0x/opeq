import { readFileSync } from "node:fs";
import * as L from "../lib/legacy.js";
import { scanBlock, blockTxs, blockHash } from "../lib/pqindex.js";
import { match, annotate, looksLike } from "../lib/pqmatch.js";
import * as Q4 from "../lib/qv4.js";
import * as Q3 from "../lib/qv3.js";
import { sha256 } from "../lib/sha256.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const v4 = readFileSync(new URL("../../proof/quantum-v4-regtest/blocks.txt", import.meta.url), "utf8").trim().split("\n");
const raw120 = L.unhex(v4[119].trim());
const r = scanBlock(raw120);
ok(r.spends.length === 1 && r.spends[0].family === "pqsb-segwit-88" && r.spends[0].txid === "df8509596233ad54b5a1224affca173fd5c988cf4eb0fbcf76897f0d2c3a7e3d", "the 88-bit regtest withdrawal is found in block 120 with its txid");
let quiet = 0;
for (let i = 0; i < 100; i++) { const s = scanBlock(L.unhex(v4[i].trim())); quiet += s.spends.length + s.locks.length; }
ok(quiet === 0, "ordinary regtest blocks give no hits");
const v1 = readFileSync(new URL("../../proof/quantum-regtest/blocks.txt", import.meta.url), "utf8").trim().split("\n");
let qsbLocks = 0, qsbBig = 0;
for (const line of v1.slice(100)) { const s = scanBlock(L.unhex(line.trim())); qsbLocks += s.locks.filter((x) => x.family === "qsb-family").length; qsbBig += s.bigInputs.length; }
ok(qsbLocks >= 1 && qsbBig >= 1, `the QSB regtest vault lock and its large spend are noticed (${qsbLocks} locks, ${qsbBig} large inputs)`);
const decoy = Uint8Array.from([0x00, 0x63, ...Array(8).fill(0xab), ...Array(40).fill(0).flatMap(() => [20, ...Array(20).fill(7)]), ...Array(9).fill(0).flatMap(() => [0x82, 1, 55, 0x88]), 0x68, 0x51]);
ok(match(decoy, true) === null, "a decoy with the right ingredients in a dead branch does not match");
const b96 = Q4.build(sha256(new Uint8Array([5])), Q4.LEVELS[96]).script;
ok(match(b96, true) && match(b96, true).id === "pqsb-segwit-96" && match(b96, false) === null, "a 96-bit vault script matches only as SegWit");
const b140 = Q3.build(sha256(new Uint8Array([6])), Q3.LEVELS[140]).script;
ok(match(b140, false) && match(b140, false).id === "pqsb-legacy-140", "a 140-bit legacy script matches its template");
const a = annotate(b96, match(b96, true));
ok(a.filter((x) => x.role.startsWith("the owner's commitment")).length === 79 && a.filter((x) => x.role.startsWith("co-signing key")).length === 1 && a.filter((x) => x.role.startsWith("exact-length rule")).length === 9, "annotation labels 79 commitments, the co-signing key and 9 exact-length rules");
ok(blockHash(raw120).length === 64 && [...blockTxs(raw120)].length >= 2, "block parsing walks every transaction");
import { verifyBlock } from "../lib/pqindex.js";
let allOk = true;
for (const line of [...v4, ...v1]) { try { verifyBlock(L.unhex(line.trim())); } catch (e) { allOk = false; console.log(e.message); break; } }
ok(allOk, "every regtest block passes the work, merkle root and witness commitment checks");
const forged = L.unhex(v4[119].trim()); forged[forged.length - 10] ^= 1;
let caught = ""; try { verifyBlock(forged); } catch (e) { caught = e.message; }
ok(/merkle|commitment|trailing|bytes/.test(caught), `a block with one changed byte is refused (${caught})`);
const badwork = L.unhex(v4[119].trim()); badwork[72] = 0x00; badwork[73] = 0x00; badwork[74] = 0x01; badwork[75] = 0x03;
let w = ""; try { verifyBlock(badwork); } catch (e) { w = e.message; }
ok(/target/.test(w), "a block that does not meet its target is refused");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
