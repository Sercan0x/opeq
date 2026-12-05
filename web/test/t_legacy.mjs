import { readFileSync, existsSync } from "node:fs";
import * as L from "../lib/legacy.js";

const dir = process.argv[2] || process.env.BTC_TEST_DATA;
if (!dir || !existsSync(`${dir}/sighash.json`)) { console.log("usage: node t_legacy.mjs <folder with Bitcoin Core sighash.json>"); process.exit(2); }
let pass = 0, fail = 0;
for (const row of JSON.parse(readFileSync(`${dir}/sighash.json`, "utf8"))) {
  if (row.length !== 5) continue;
  const [rawTx, script, index, hashType, expect] = row;
  const got = L.hex(L.legacySighash(L.parseTx(L.unhex(rawTx)), index, L.unhex(script), hashType).reverse());
  if (got === expect) pass++; else { fail++; if (fail <= 5) console.log("FAIL", index, hashType, got, expect); }
}
console.log(`sighash.json: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
