import { sha256 } from "./sha256.js";
import { hash160, segwitEncode, NETWORKS, hex } from "./bitcoin.js";

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
export const TAG = "OPEQ quantum tripwire v1";
export const CANARIES = 3;
export const EARLY = [
  ["0e3e2357e806b6cdb1f70b54c3a3a17b6714ee1f0e68bebb44a74b1efd512098", 1],
  ["9b0fc92260312ce44e74ef369f5c66bbb85848f2eddd5a7a1cde251e54ccfdd5", 2],
  ["999e1c837c76a1b7fbb7e57baf87b309960f5ffefbf2a9b95dd890602272f644", 3],
  ["df2b060fa2e5e9c8ed5eaf6a45c13753ec8c63282b2688322eba40cd98ea067a", 4],
  ["63522845d294ee9b0188ae5cac91bf389a0c3723f084ca1025e7d9cdfe481ce1", 5],
  ["20251a76e64e920e58291a30d4b212939aae976baca40e70818ceaa596fb9d37", 6],
  ["8aa673bc752f2851fd645d6a0a92917e967083007d9c1684f9423b100540673f", 7],
  ["a6f7f1c0dad0f2eb6b13c4f33de664b1b0e9f22efad5994a6d5b6086d85e85e3", 8],
  ["d3ad39fa52a89997ac7381c95eeffeaf40b66af7a57e9eba144be0a175a12b11", 10],
  ["f8325d8f7fa5d658ea143629288d0530d2710dc9193ddc067439de803c37066e", 11],
  ["3b96bb7e197ef276b85131afd4a09c059cc368133a26ca04ebffb0ab4f75c8b8", 12],
];
export const CHECK_EVERY = 6 * 3600 * 1000;

function pow(b, e) {
  let r = 1n;
  b %= P;
  while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; }
  return r;
}

export function nums(index) {
  for (let ctr = 0; ctr < 1000; ctr++) {
    const h = sha256(new TextEncoder().encode(`${TAG}/${index}/${ctr}`));
    let x = 0n;
    for (const b of h) x = (x << 8n) | BigInt(b);
    if (x >= P) continue;
    const rhs = (pow(x, 3n) + 7n) % P;
    const y = pow(rhs, (P + 1n) / 4n);
    if ((y * y) % P !== rhs) continue;
    const pub = new Uint8Array(33);
    pub[0] = 2;
    pub.set(h, 1);
    return { index, ctr, pub };
  }
  throw new Error("no curve point found");
}

export function canaries(net = "main") {
  return Array.from({ length: CANARIES }, (_, i) => {
    const n = nums(i);
    return { ...n, pubHex: hex(n.pub), address: segwitEncode(NETWORKS[net].hrp, 0, hash160(n.pub)) };
  });
}

export async function check(api, net = "main", strict = false) {
  const out = { canaryMoved: [], earlyMoved: [], errors: 0, at: Date.now() };
  for (const c of canaries(net)) {
    try { const st = await api.address(c.address, strict); if (st.spent > 0) out.canaryMoved.push(c.address); else if (st.complete === false) out.errors++; }
    catch { out.errors++; }
  }
  if (net === "main") {
    for (const [txid, height] of EARLY) {
      try { if (await api.outspent(txid, 0, strict)) out.earlyMoved.push(height); }
      catch { out.errors++; }
      if (api.pace) await new Promise((r) => setTimeout(r, api.pace));
    }
  }
  out.level = out.canaryMoved.length || out.earlyMoved.length >= 2 ? "alarm" : out.earlyMoved.length === 1 ? "watch" : "none";
  return out;
}
