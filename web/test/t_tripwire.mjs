import { execFileSync } from "node:child_process";
import * as T from "../lib/tripwire.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };

const c = T.canaries("main");
const py = execFileSync("python3", [new URL("../../verify_tripwire.py", import.meta.url).pathname], { encoding: "utf8" });
ok(c.every((x) => py.includes(x.pubHex) && py.includes(x.address)), "the JS canaries match the independent Python derivation, key for key and address for address");
ok(new Set(c.map((x) => x.address)).size === 3 && c.every((x) => x.address.startsWith("bc1q")), "three distinct bc1q canary addresses");
ok(T.EARLY.length === 11 && !T.EARLY.some(([, h]) => h === 9), "eleven of Satoshi's 2009 coins are watched, leaving out block 9, which he spent to Hal Finney");

const api = (spentCanary, early) => ({
  async address(a) { return { funded: 1, spent: spentCanary.includes(a) ? 1 : 0, balance: 0n }; },
  async outspent(txid) { return early.includes(txid); },
});
let r = await T.check(api([], []), "main");
ok(r.level === "none" && r.errors === 0, "quiet when nothing has moved");
r = await T.check(api([], [T.EARLY[0][0]]), "main");
ok(r.level === "watch", "one of Satoshi's coins moving is a watch, since its owner could have moved it");
r = await T.check(api([], [T.EARLY[0][0], T.EARLY[5][0]]), "main");
ok(r.level === "alarm", "two of Satoshi's coins moving is an alarm");
r = await T.check(api([c[1].address], []), "main");
ok(r.level === "alarm" && r.canaryMoved.length === 1, "any tripwire coin moving is an alarm on its own, since nobody holds its key");
r = await T.check({ async address() { throw new Error("down"); }, async outspent() { throw new Error("down"); } }, "main");
ok(r.errors === 14 && r.level === "none", "a network failure is counted, not mistaken for an alarm");

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
