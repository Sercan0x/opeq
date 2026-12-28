import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as Q4 from "../web/lib/qv4.js";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";
import { segwitEncode } from "../web/lib/bitcoin.js";

const tool = join(dirname(fileURLToPath(import.meta.url)), "vault.mjs");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const addr = (b) => segwitEncode("bcrt", 0, new Uint8Array(20).fill(b));
const run = (...a) => execFileSync("node", [tool, ...a], { encoding: "utf8" });

function session(extra, edit) {
  const dir = mkdtempSync(join(tmpdir(), "opeq-cells-"));
  run("new", dir, "--network", "regtest", "--scheme", "v4", "--test-level", ...extra);
  if (edit) { const v = JSON.parse(readFileSync(join(dir, "vault.json"), "utf8")); edit(v); writeFileSync(join(dir, "vault.json"), JSON.stringify(v)); }
  run("plan", dir, "--amount", "500000", "--tranches", "1", "--withdraw-fee-rate", "2", "--fund-fee-rate", "2", "--hot", addr(4), "--change", addr(5), "--utxo", `${"ab".repeat(32)}:0:900000:${addr(6)}`);
  const v = JSON.parse(readFileSync(join(dir, "vault.json"), "utf8"));
  const master = L.unhex(readFileSync(join(dir, "master.key"), "utf8").trim());
  const out = L.hex(L.parseTx(L.unhex(v.plan.unsignedHex)).outs[0].script);
  rmSync(dir, { recursive: true, force: true });
  return { v, out, at: (params) => L.hex(Q4.p2wsh(Q4.build(QV.vaultSeed(master, 0), params))) };
}

const fresh = session([]);
ok(fresh.v.cells === true, "a new v4 session records cells: true");
ok(fresh.out === fresh.at(Q4.CELL_TEST_LEVEL) && fresh.out !== fresh.at(Q4.TEST_LEVEL), "its vault output is the cell vault of the words");
const uniform = session(["--uniform"]);
ok(!uniform.v.cells && uniform.out === uniform.at(Q4.TEST_LEVEL), "--uniform makes a vault without cells, as before 1.24");
const older = session([], (v) => { delete v.cells; });
ok(older.out === older.at(Q4.TEST_LEVEL), "a session written before 1.24 (no cells field) keeps its old vault");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
