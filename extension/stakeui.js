import * as K from "./lib/stake.js";
import { pubkey, b58encode, eq, isOnCurve } from "./lib/solana.js";

const CU = 200000;
let x = null;
let cache = null;

const short = (k) => { const s = typeof k === "string" ? k : b58encode(k); return `${s.slice(0, 6)}…${s.slice(-6)}`; };
const sol = (l) => (Number(l) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 9 });
const me = () => x.session().wallet;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const PHASE = { active: "Earning rewards", activating: "Starting, earns from the next epoch", deactivating: "Unstaking, ready after this epoch", inactive: "Not staked", unknown: "Unknown" };

async function epochNow() {
  const e = await x.rpc().call("getEpochInfo", [{ commitment: "confirmed" }]);
  if (!e || !Number.isSafeInteger(e.epoch)) throw new Error("could not read the current epoch; try again in a minute");
  return e.epoch;
}

async function load() {
  const [mine, epoch] = await Promise.all([K.listMine(x.rpc(), me()), epochNow()]);
  cache = { ...mine, epoch };
  return cache;
}

async function fillValidators() {
  const sel = x.$("st-val");
  if (sel.options.length > 1) return;
  const list = await K.validators(x.rpc(), 40);
  sel.replaceChildren(...list.map((v) => { const o = el("option", null, `${short(v.vote)}, ${v.commission}% fee, ${Math.round(Number(v.stake) / 1e9).toLocaleString("en-US")} SOL staked`); o.value = v.vote; return o; }));
  const other = el("option", null, "Another validator (paste its vote account)"); other.value = "";
  sel.append(other);
}

function card(a, epoch) {
  const v = K.view(a.address, a.lamports, a.state, epoch, me());
  const box = el("div", "ms-prop");
  box.append(el("p", "mono", `${sol(a.lamports)} SOL`));
  box.append(el("p", "hint", `${PHASE[v.phase] || v.phase}${v.validator ? `, validator ${short(v.validator)}` : ""}`));
  if (v.bunker) box.append(el("p", "hint", `Bunker mode: withdrawals go to ${short(v.withdrawer)} and need this wallet to unlock them first.`));
  const row = el("div", "row");
  const btn = (label, fn, cls = "btn btn-line btn-sm") => { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", () => x.guard(() => fn(a, v))); row.append(b); };
  if (v.mine.staker && (v.phase === "active" || v.phase === "activating")) btn("Unstake", unstake);
  if (v.mine.staker && v.kind === "initialized") btn("Stake it", delegateExisting);
  if (v.phase === "inactive" && v.mine.withdrawer && !v.locked) btn("Withdraw to wallet", withdraw, "btn btn-solid btn-sm");
  if (v.phase === "inactive" && v.bunker) btn("Unlock for withdrawal", unlock, "btn btn-solid btn-sm");
  if (v.phase === "inactive" && !v.locked && !v.mine.withdrawer) box.append(el("p", "hint", `Unlocked. Withdraw it with the wallet of ${short(v.withdrawer)}.`));
  const link = el("a", "btn btn-quiet btn-sm", "View"); link.href = `https://explorer.solana.com/address/${v.address}${x.NET.explorerQuery || ""}`; link.target = "_blank"; link.rel = "noopener noreferrer"; row.append(link);
  box.append(row);
  return box;
}

export async function refresh() {
  if (!x || !x.session()) return;
  const list = x.$("st-list");
  list.replaceChildren(el("p", "hint", "Loading your stake accounts..."));
  const c = await load();
  list.replaceChildren(...(c.list.length ? c.list.map((a) => card(a, c.epoch)) : [el("p", "hint", "No stake accounts yet.")]));
  fillValidators().catch(() => {});
}

async function voteFromForm() {
  const sel = x.$("st-val");
  let vote = sel.value;
  if (!vote) {
    vote = x.$("st-vote-in").value.trim();
    if (!vote) throw new Error("paste the validator's vote account address");
  }
  const key = pubkey(vote);
  const acc = await x.rpc().account(key);
  if (!acc || b58encode(acc.owner) !== "Vote111111111111111111111111111111111111111") throw new Error("that address is not a validator vote account on this network");
  return key;
}

async function stakeFlow() {
  const amount = x.parseSol(x.$("st-amt").value);
  const coldText = x.$("st-cold").value.trim();
  let cold = null;
  if (coldText) {
    cold = pubkey(coldText);
    if (!isOnCurve(cold)) throw new Error("the cold wallet address must be a normal wallet address that can sign (a Ledger, Phantom or Solflare account), not a program or vault address");
    if (eq(cold, me())) throw new Error("for bunker mode, put your other (cold) wallet's address here, not this wallet's");
  }
  const rpc = x.rpc();
  const [rent, minRes] = await Promise.all([rpc.call("getMinimumBalanceForRentExemption", [K.SPACE]), rpc.call("getStakeMinimumDelegation", [{ commitment: "confirmed" }])]);
  const min = BigInt((minRes && minRes.value) || 0) ;
  if (amount < min) throw new Error(`Solana needs at least ${sol(min)} SOL in a stake`);
  const vote = await voteFromForm();
  const c = cache || (await load());
  const n = c.next;
  const seed = K.seedFor(n);
  const addr = K.addressFor(me(), seed);
  if (await rpc.account(addr)) throw new Error("a stake account already sits at the next address; refresh and try again");
  const total = amount + BigInt(rent);
  const bal = BigInt(await rpc.balance(me()));
  if (bal < total) throw new Error(`this needs ${sol(total)} SOL (the stake plus a ${sol(rent)} SOL deposit that comes back when you withdraw); the wallet has ${sol(bal)}`);
  const auth = cold ? { staker: me(), withdrawer: cold, custodian: me(), lockEpoch: K.BUNKER_EPOCH } : { staker: me(), withdrawer: me() };
  const first = [K.createIx(me(), addr, seed, total), K.initializeIx(addr, auth)];
  const plan = await x.planTopup(first, [], total);
  const rows = [["Stake", `${sol(amount)} SOL`], ["Validator", b58encode(vote), true], ["Deposit", `${sol(rent)} SOL, returned when you withdraw`], ["Stake account", b58encode(addr), true]];
  if (cold) rows.push(["Withdrawals go to", b58encode(cold), true]);
  rows.push(["Network fee", `${await x.fee(CU)} for each of 2 transactions`]);
  const notes = cold
    ? [{ text: "Bunker mode. Only your cold wallet can withdraw this SOL, and only after this wallet unlocks it with a quantum-resistant signature. Someone who breaks the cold wallet's key alone cannot take it." }, { text: "To get the SOL back: Unstake here, wait for the epoch to end, press Unlock for withdrawal, then withdraw with the cold wallet (Solana CLI or a wallet that shows stake accounts by withdraw authority).", warn: true }]
    : [{ text: "The stake account is controlled by this wallet's quantum-resistant signature. No Ed25519 key can unstake or withdraw it." }, { text: "Unstaking takes until the end of the current epoch (about 2 to 3 days). Rewards come from the network through the validator, minus its fee." }];
  if (plan.note) notes.push({ text: plan.note.trim() });
  if (!(await x.ask({ ...x.tag(), title: cold ? "Stake SOL in bunker mode" : "Stake SOL", rows, notes }, "Stake"))) return;
  const s1 = await x.run("creating the stake account, grinding the signature", first, plan, { cu: CU, spend: total });
  x.log(`stake account created: ${b58encode(addr)}: ${s1}`, "ok");
  const s2 = await x.run("delegating to the validator, grinding the signature", [K.delegateIx(addr, vote, me())], await x.planTopup([], [], 0n), { cu: CU });
  x.log(`staked ${sol(amount)} SOL with ${b58encode(vote)}: ${s2}`, "ok");
  x.ok(`Staked ${sol(amount)} SOL. It starts earning from the next epoch.`);
  x.$("st-amt").value = "";
  await refresh();
}

async function delegateExisting(a) {
  const vote = await voteFromForm();
  if (!(await x.ask({ ...x.tag(), title: "Stake this account", rows: [["Stake account", b58encode(a.address), true], ["Validator", b58encode(vote), true]], notes: [] }, "Stake"))) return;
  const sig = await x.run("delegating, grinding the signature", [K.delegateIx(a.address, vote, me())], await x.planTopup([], [], 0n), { cu: CU });
  x.log(`stake ${b58encode(a.address)} delegated: ${sig}`, "ok");
  await refresh();
}

async function unstake(a) {
  if (!(await x.ask({ ...x.tag(), title: "Unstake", rows: [["Stake account", b58encode(a.address), true], ["Amount", `${sol(a.lamports)} SOL`]], notes: [{ text: "The stake stops earning and becomes withdrawable after the current epoch ends, in about 2 to 3 days." }] }, "Unstake"))) return;
  const sig = await x.run("unstaking, grinding the signature", [K.deactivateIx(a.address, me())], await x.planTopup([], [], 0n), { cu: CU });
  x.log(`unstake started for ${b58encode(a.address)}: ${sig}`, "ok");
  x.ok("Unstaking. Withdraw after the current epoch ends.");
  await refresh();
}

async function withdraw(a) {
  if (!(await x.ask({ ...x.tag(), title: `Withdraw ${sol(a.lamports)} SOL`, rows: [["From stake account", b58encode(a.address), true], ["To", "this wallet"]], notes: [{ text: "Everything in the stake account, including the deposit, comes back and the stake account closes." }] }, "Withdraw"))) return;
  const sig = await x.run("withdrawing, grinding the signature", [K.withdrawIx(a.address, me(), me(), a.lamports)], await x.planTopup([], [], 0n), { cu: CU });
  x.log(`withdrew ${sol(a.lamports)} SOL from stake ${b58encode(a.address)}: ${sig}`, "ok");
  x.ok(`Withdrew ${sol(a.lamports)} SOL.`);
  await refresh();
}

async function unlock(a, v) {
  if (!(await x.ask({ ...x.tag(), title: "Unlock for withdrawal", rows: [["Stake account", b58encode(a.address), true], ["Then withdraw with", v.withdrawer, true]], notes: [{ text: "This removes the bunker lock, so the cold wallet alone can withdraw. Withdraw with it right after; until then its key alone is enough to move this SOL.", warn: true }] }, "Unlock"))) return;
  const sig = await x.run("unlocking, grinding the signature", [K.liftLockupIx(a.address, me())], await x.planTopup([], [], 0n), { cu: CU });
  x.log(`bunker lock lifted on ${b58encode(a.address)}: ${sig}`, "ok");
  x.ok("Unlocked. Withdraw now with the cold wallet.");
  await refresh();
}

export function init(ctx) {
  x = ctx;
  x.$("st-go").addEventListener("click", () => x.guard(stakeFlow));
  x.$("st-refresh").addEventListener("click", () => x.guard(refresh));
  x.$("st-val").addEventListener("change", () => x.$("st-vote-box").classList.toggle("hidden", x.$("st-val").value !== ""));
}
