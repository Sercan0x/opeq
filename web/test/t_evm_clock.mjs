import { EvmChain, takeoverPlan } from "../lib/evmwallet.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const rejects = async (p, re, m) => { try { await p; ok(false, m); } catch (e) { ok(re.test(e.message), `${m} (${e.message})`); } };
const src = (t) => ({ call: async (m) => { if (m !== "eth_getBlockByNumber") throw new Error("unexpected " + m); return { timestamp: "0x" + Math.floor(t).toString(16) }; } });
const chain = (a, b) => { const c = Object.create(EvmChain.prototype); c.rpc = src(a); c.check = b === null ? null : src(b); return c; };

const now = Date.now() / 1000, day28 = 28 * 3600;
ok(takeoverPlan(now).leaf === takeoverPlan(now - day28).leaf && takeoverPlan(now).deadline !== takeoverPlan(now - day28).deadline, "a time 28 hours off picks the same takeover leaf with another deadline, which is why the time must be trusted");
ok(Math.abs((await chain(now, now - 5).trustedNow()) - (now - 5)) < 2, "two sources that agree give the earlier of their times");
await rejects(chain(now - day28, now).trustedNow(), /disagree/, "a primary source 28 hours off is refused against the second source");
await rejects(chain(now - day28, now - day28).trustedNow(), /far from this computer's clock/, "two sources that agree on a time 28 hours off are refused against the computer's clock");
await rejects(chain(now + 3600, null).trustedNow(), /far from this computer's clock/, "with no second source, a time an hour off is refused");
ok(Math.abs((await chain(now - 60, null).trustedNow()) - (now - 60)) < 2, "a normal block a minute old passes");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
