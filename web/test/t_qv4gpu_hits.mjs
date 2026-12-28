import { V4Gpu, HIT_CAP } from "../lib/qv4gpu.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const fake = (isHit) => {
  const g = Object.create(V4Gpu.prototype);
  g.calls = 0;
  g.run = async (base, count) => {
    g.calls++;
    const all = []; for (let x = base; x < base + count; x++) if (isHit(x)) all.push(x);
    return { found: all.length, hits: all.slice(0, HIT_CAP) };
  };
  return g;
};

const dense = fake((x) => x % 3 === 0);
const got = await dense.allHits(0, 100000);
ok(got.length === 33334 && got.every((x, i) => x === 3 * i), `33,334 hits in one chunk all come back (cap ${HIT_CAP} per dispatch)`);
const sparse = fake((x) => x % 5000 === 0);
const few = await sparse.allHits(0, 100000);
ok(few.length === 20 && sparse.calls === 1, "a chunk under the cap takes one dispatch");
const edge = fake(() => true);
const one = await edge.allHits(7, 1);
ok(one.length === 1 && one[0] === 7, "a single nonce is returned even if it alone fills the buffer");
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
