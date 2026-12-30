import * as TW from "../lib/tripwire.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const canary = TW.canaries("main")[0].address;
const api = (servers) => ({
  async address(a, strict) {
    const r = servers.map((s) => ({ funded: 1, spent: s.moved && a === canary ? 1 : 0 }));
    const pick = strict ? Math.min : Math.max;
    return { funded: 1, spent: pick(...r.map((x) => x.spent)), complete: true };
  },
  async outspent(txid, vout, strict) { const r = servers.map(() => false); return strict ? r.every(Boolean) : r.some(Boolean); },
});
const decide = async (a) => { const strict = await TW.check(a, "main", true); const loose = await TW.check(a, "main", false); return strict.level === "none" && loose.level === "none" && !loose.errors ? "clear" : "keep"; };
ok((await decide(api([{ moved: true }, { moved: false }]))) === "keep", "one server reports the canary moved, the other not: the alarm stays on");
ok((await decide(api([{ moved: false }, { moved: false }]))) === "clear", "both servers report nothing moved: the alarm clears");
ok((await decide(api([{ moved: true }, { moved: true }]))) === "keep", "both servers report the move: the alarm stays on");
const strictOnly = await TW.check(api([{ moved: true }, { moved: false }]), "main", true);
ok(strictOnly.level === "none", "the strict check alone would have cleared it, which was the bug");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
