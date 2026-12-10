import { pubkey, b58encode, eq, concat, u32, u64, SYSTEM } from "./solana.js";
import { sha256 } from "./sha256.js";

export const STAKE = pubkey("Stake11111111111111111111111111111111111111");
export const RENT = pubkey("SysvarRent111111111111111111111111111111111");
export const CLOCK = pubkey("SysvarC1ock11111111111111111111111111111111");
export const HISTORY = pubkey("SysvarStakeHistory1111111111111111111111111");
export const CONFIG = pubkey("StakeConfig11111111111111111111111111111111");
export const SPACE = 200;
export const NEVER = 0xffffffffffffffffn;
export const BUNKER_EPOCH = 0xfffffffffffffffen;
const enc = new TextEncoder();
const ZERO = new Uint8Array(32);

export const seedFor = (n) => `opeq-stake-${n}`;
export const addressFor = (base, seed) => sha256(base, enc.encode(seed), STAKE);

export function createIx(from, stake, seed, lamports) {
  const s = enc.encode(seed);
  if (s.length > 32) throw new Error("stake seed too long");
  return [SYSTEM, [[from, true, true], [stake, false, true], [from, true, false]], concat(u32(3), from, u64(s.length), s, u64(lamports), u64(SPACE), STAKE)];
}

export function initializeIx(stake, { staker, withdrawer, custodian = null, lockEpoch = 0n }) {
  return [STAKE, [[stake, false, true], [RENT, false, false]], concat(u32(0), staker, withdrawer, u64(0), u64(custodian ? lockEpoch : 0n), custodian || ZERO)];
}

export const delegateIx = (stake, vote, staker) => [STAKE, [[stake, false, true], [vote, false, false], [CLOCK, false, false], [HISTORY, false, false], [CONFIG, false, false], [staker, true, false]], u32(2)];
export const deactivateIx = (stake, staker) => [STAKE, [[stake, false, true], [CLOCK, false, false], [staker, true, false]], u32(5)];
export const withdrawIx = (stake, to, withdrawer, lamports) => [STAKE, [[stake, false, true], [to, false, true], [CLOCK, false, false], [HISTORY, false, false], [withdrawer, true, false]], concat(u32(4), u64(lamports))];
export const liftLockupIx = (stake, custodian) => [STAKE, [[stake, false, true], [custodian, true, false]], concat(u32(6), Uint8Array.of(1), u64(0), Uint8Array.of(1), u64(0), Uint8Array.of(0))];

const rd64 = (b, o) => { let v = 0n; for (let k = 7; k >= 0; k--) v = (v << 8n) | BigInt(b[o + k]); return v; };

export function parse(data) {
  if (!(data instanceof Uint8Array) || data.length !== SPACE) throw new Error("not a stake account");
  const kind = data[0] | (data[1] << 8) | (data[2] << 16) | (data[3] << 24);
  if (kind !== 1 && kind !== 2) return { kind: kind === 0 ? "uninitialized" : "other" };
  const out = {
    kind: kind === 1 ? "initialized" : "delegated",
    reserve: rd64(data, 4),
    staker: data.slice(12, 44),
    withdrawer: data.slice(44, 76),
    lockUnix: BigInt.asIntN(64, rd64(data, 76)),
    lockEpoch: rd64(data, 84),
    custodian: data.slice(92, 124),
  };
  if (kind === 2) Object.assign(out, { voter: data.slice(124, 156), stake: rd64(data, 156), activation: rd64(data, 164), deactivation: rd64(data, 172) });
  return out;
}

export function phase(s, epoch) {
  const e = BigInt(epoch);
  if (s.kind === "initialized") return "inactive";
  if (s.kind !== "delegated") return "unknown";
  if (s.deactivation === NEVER) return s.activation >= e ? "activating" : "active";
  return e > s.deactivation ? "inactive" : "deactivating";
}

export const locked = (s, epoch, now = Math.floor(Date.now() / 1000)) => s.lockEpoch > BigInt(epoch) || s.lockUnix > BigInt(now);

export function role(s, me) {
  return { staker: eq(s.staker, me), withdrawer: eq(s.withdrawer, me), custodian: eq(s.custodian, me) && !eq(s.custodian, ZERO) };
}

export function view(addr, lamports, s, epoch, me) {
  const r = role(s, me);
  const lock = locked(s, epoch);
  return {
    address: b58encode(addr), lamports, phase: phase(s, epoch), kind: s.kind,
    validator: s.voter ? b58encode(s.voter) : null, staked: s.stake || 0n,
    staker: b58encode(s.staker), withdrawer: b58encode(s.withdrawer), custodian: lock ? b58encode(s.custodian) : null,
    bunker: lock && r.custodian && !r.withdrawer, locked: lock, mine: r,
  };
}

export async function listMine(rpc, me, { batch = 16, max = 512 } = {}) {
  const out = [];
  let top = -1, empty = 0;
  for (let n = 0; n < max && empty < 2; n += batch) {
    const keys = Array.from({ length: batch }, (_, k) => addressFor(me, seedFor(n + k)));
    const res = await rpc.call("getMultipleAccounts", [keys.map(b58encode), { encoding: "base64", commitment: "confirmed" }]);
    if (!res || !Array.isArray(res.value) || res.value.length !== batch) throw new Error("could not read the stake accounts; try again in a minute");
    let any = false;
    res.value.forEach((v, k) => {
      if (!v) return;
      any = true;
      top = Math.max(top, n + k);
      if (v.owner !== b58encode(STAKE)) return;
      let state;
      try { state = parse(Uint8Array.from(atob(v.data[0]), (c) => c.charCodeAt(0))); } catch { return; }
      out.push({ n: n + k, seed: seedFor(n + k), address: keys[k], lamports: BigInt(v.lamports), state });
    });
    empty = any ? 0 : empty + 1;
  }
  return { list: out, next: top + 1 };
}

export async function validators(rpc, max = 40) {
  const v = await rpc.call("getVoteAccounts", [{ commitment: "confirmed", keepUnstakedDelinquents: false }]);
  return (v && Array.isArray(v.current) ? v.current : []).filter((x) => x.epochVoteAccount && typeof x.votePubkey === "string" && Number.isInteger(x.commission) && x.commission <= 10).sort((a, b) => b.activatedStake - a.activatedStake).slice(0, max).map((x) => ({ vote: x.votePubkey, node: x.nodePubkey, commission: x.commission, stake: BigInt(x.activatedStake) }));
}
