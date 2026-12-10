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
  if (!v.mine.staker || !v.mine.withdrawer) box.append(el("p", "hint", "This wallet does not control this stake account fully; it was changed outside OPEQ."));
  const row = el("div", "row");
  const btn = (label, fn, cls = "btn btn-line btn-sm") => { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", () => x.guard(() => fn(a, v))); row.append(b); };
  if (v.mine.staker && (v.phase === "active" || v.phase === "activating")) btn("Unstake", unstake);
  if (v.mine.staker && v.kind === "initialized") btn("Stake it", delegateExisting);
  if (v.phase === "inactive" && v.mine.withdrawer && !v.locked) btn("Withdraw to wallet", withdraw, "btn btn-solid btn-sm");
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
  const rpc = x.rpc();
  const [rent, minRes] = await Promise.all([rpc.call("getMinimumBalanceForRentExemption", [K.SPACE]), rpc.call("getStakeMinimumDelegation", [{ commitment: "confirmed" }])]);
  if (!minRes || !Number.isSafeInteger(minRes.value) || minRes.value <= 0) throw new Error("could not read Solana's minimum stake; try again in a minute");
  const min = BigInt(minRes.value);
  if (amount < min) throw new Error(`Solana needs at least ${sol(min)} SOL in a stake`);
  const vote = await voteFromForm();
  const c = cache || (await load());
  let n = c.next, seed, addr;
  for (let tries = 0; ; tries++) {
    if (tries >= 32) throw new Error("the next stake addresses are all in use; press Refresh and try again");
    seed = K.seedFor(n);
    addr = K.addressFor(me(), seed);
    if (!(await rpc.account(addr))) break;
    n++;
  }
  const total = amount + BigInt(rent);
  const bal = BigInt(await rpc.balance(me()));
  if (bal < total) throw new Error(`this needs ${sol(total)} SOL (the stake plus a ${sol(rent)} SOL deposit that comes back when you withdraw); the wallet has ${sol(bal)}`);
  const auth = { staker: me(), withdrawer: me() };
  const first = [K.createIx(me(), addr, seed, total), K.initializeIx(addr, auth)];
  const plan = await x.planTopup(first, [], total);
  const rows = [["Stake", `${sol(amount)} SOL`], ["Validator", b58encode(vote), true], ["Deposit", `${sol(rent)} SOL, returned when you withdraw`], ["Stake account", b58encode(addr), true]];
  rows.push(["Network fee", `${await x.fee(CU)} for each of 2 transactions`]);
  const notes = [{ text: "The stake account is controlled by this wallet's quantum-resistant signature. No Ed25519 key can unstake or withdraw it." }, { text: "Unstaking takes until the end of the current epoch (about 2 to 3 days). Rewards come from the network through the validator, minus its fee." }];
  if (plan.note) notes.push({ text: plan.note.trim() });
  if (!(await x.ask({ ...x.tag(), title: "Stake SOL", rows, notes }, "Stake"))) return;
  const s1 = await x.run("creating the stake account, grinding the signature", first, plan, { cu: CU, spend: total });
  x.log(`stake account created: ${b58encode(addr)}: ${s1}`, "ok");
  let s2;
  try { s2 = await x.run("delegating to the validator, grinding the signature", [K.delegateIx(addr, vote, me())], await x.planTopup([], [], 0n), { cu: CU }); }
  catch (e) { await refresh().catch(() => {}); throw new Error(`the stake account was created but not staked yet (${e.message}); press Stake it on it to finish`); }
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

async function withdraw(a0) {
  const fresh = await x.rpc().account(a0.address);
  if (!fresh || b58encode(fresh.owner) !== b58encode(K.STAKE)) throw new Error("this stake account is gone; press Refresh");
  const a = { ...a0, lamports: BigInt(fresh.lamports) };
  if (!(await x.ask({ ...x.tag(), title: `Withdraw ${sol(a.lamports)} SOL`, rows: [["From stake account", b58encode(a.address), true], ["To", "this wallet"]], notes: [{ text: "Everything in the stake account, including the deposit, comes back and the stake account closes." }] }, "Withdraw"))) return;
  const sig = await x.run("withdrawing, grinding the signature", [K.withdrawIx(a.address, me(), me(), a.lamports)], await x.planTopup([], [], 0n), { cu: CU });
  x.log(`withdrew ${sol(a.lamports)} SOL from stake ${b58encode(a.address)}: ${sig}`, "ok");
  x.ok(`Withdrew ${sol(a.lamports)} SOL.`);
  await refresh();
}

export function init(ctx) {
  x = ctx;
  x.$("st-go").addEventListener("click", () => x.guard(stakeFlow));
  x.$("st-refresh").addEventListener("click", () => x.guard(refresh));
  x.$("st-val").addEventListener("change", () => x.$("st-vote-box").classList.toggle("hidden", x.$("st-val").value !== ""));
}
