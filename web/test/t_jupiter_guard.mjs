import * as J from "../lib/jupiter.js";
import * as T from "../lib/tokens.js";
import { b58encode, pubkey, findPda, eq } from "../lib/solana.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const id = b58encode;
const W = pubkey("CT3GwaLiPNdDhW6rx7azCXGhtzcU7vvJ1Q8tMiRDg5jC");
const USDC = pubkey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const USDT = pubkey("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB");
const WHIRL = pubkey("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const POOL = pubkey("Gud4kSGGcug3q5o77pgN5pywJxk2sfSBNCDTWkyWE8rk");
const EVT = pubkey("D8cy77BBepLMngZx6ZukaTff5hCt1HrWyKk3Hnd9oitf");
const le = (v, n) => { const b = new Uint8Array(n); let x = BigInt(v); for (let i = 0; i < n; i++) { b[i] = Number(x & 255n); x >>= 8n; } return b; };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
const hexb = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
const b64 = (u) => btoa(String.fromCharCode(...u));
const tok = (amt, owner, mint) => { const d = new Uint8Array(165); d.set(mint, 0); d.set(owner, 32); new DataView(d.buffer).setBigUint64(64, BigInt(amt), true); d[108] = 1; return { owner: T.TOKEN, lamports: 2039280n, data: d }; };
const mintAcc = (dec) => { const d = new Uint8Array(82); d[44] = dec; d[45] = 1; return { owner: T.TOKEN, lamports: 1n, data: d }; };
const sol = (l) => ({ lamports: BigInt(l), data: new Uint8Array(0) });

const ctx = { wallet: W, inMint: USDC, outMint: USDT, inProg: T.TOKEN, outProg: T.TOKEN, amount: 1000000000n };
const inAta = T.ata(W, USDC, T.TOKEN), outAta = T.ata(W, USDT, T.TOKEN);
const auth = findPda([new TextEncoder().encode("authority"), Uint8Array.of(0)], J.JUP).key;
const swapData = (inAmt, out, slip) => cat(hexb("c1209b3341d69c81"), Uint8Array.of(0), le(1, 4), Uint8Array.of(17, 1), Uint8Array.of(100, 0, 1), le(inAmt, 8), le(out, 8), le(slip, 2), Uint8Array.of(0));
const metas = [[T.TOKEN, false, false], [auth, false, false], [W, true, false], [inAta, false, true], [T.ata(auth, USDC, T.TOKEN), false, true], [T.ata(auth, USDT, T.TOKEN), false, true], [outAta, false, true],
  [USDC, false, false], [USDT, false, false], [J.JUP, false, false], [J.JUP, false, false], [EVT, false, false], [J.JUP, false, false], [WHIRL, false, false], [POOL, false, true]];
const exe = new Set([id(J.JUP), id(T.TOKEN), id(WHIRL)]);

console.log("on-chain minimum after every swap");
const quoteOut = 998000000n, slip = 50, prior = 123456789n;
globalThis.fetch = async (url) => {
  const u = String(url);
  const body = u.includes("/quote")
    ? { inputMint: id(USDC), outputMint: id(USDT), inAmount: ctx.amount.toString(), outAmount: quoteOut.toString(), otherAmountThreshold: "0", swapMode: "ExactIn", slippageBps: slip, routePlan: [{ swapInfo: { label: "Whirlpool" } }] }
    : { setupInstructions: [], swapInstruction: { programId: id(J.JUP), accounts: metas.map(([k, s, w]) => ({ pubkey: id(k), isSigner: s, isWritable: w })), data: b64(swapData(ctx.amount, quoteOut, slip)) }, addressLookupTableAddresses: [] };
  return { ok: true, status: 200, json: async () => body };
};
const accounts = { [id(USDC)]: mintAcc(6), [id(USDT)]: mintAcc(6), [id(outAta)]: tok(prior, W, USDT), [id(inAta)]: tok(5000000000n, W, USDC) };
const rpc = {
  account: async (k) => accounts[id(k)] || null,
  tokenAccounts: async () => [{ account: id(inAta) }, { account: id(outAta) }],
  executables: async (keys) => new Map(keys.map((k) => [id(k), exe.has(id(k))])),
  lookupTable: async () => ({ addresses: [] }),
  rent: async () => 2039280,
  snapshot: async (a) => Object.assign(a.map((k) => accounts[id(k)] || null), { slot: 1 }),
};
const session = { wallet: W, execSize: async () => 900 };
const leg = await J.buildLeg(rpc, session, id(USDC), id(USDT), ctx.amount, slip, { mints: new Map() });
const tx = leg.txs[0];
const at = tx.indexOf(leg.ix.swap);
const fl = tx[at + 1];
const min = J.minOut(leg.q);
ok(fl && eq(fl[0], T.TOKEN) && fl[2][0] === 12, "a checked token transfer follows the swap");
ok(fl && eq(fl[1][0][0], outAta) && eq(fl[1][2][0], outAta) && eq(fl[1][1][0], USDT) && eq(fl[1][3][0], W) && fl[1][3][1] === true, "it moves the wallet's own output account to itself, signed by the wallet");
ok(fl && new DataView(fl[2].buffer, fl[2].byteOffset + 1, 8).getBigUint64(0, true) === prior + min && fl[2][9] === 6, `it asks for the balance before the swap plus the approved minimum (${prior} + ${min}), so the token program undoes the whole swap if less arrives`);

console.log("price checked against what the simulation delivers");
const guard = async (delivered) => {
  const r = {
    tokenAccounts: async () => [{ account: id(inAta) }, { account: id(outAta) }],
    snapshot: async (a) => Object.assign(a.map((k) => ({ [id(inAta)]: tok(5000000000n, W, USDC), [id(outAta)]: tok(0n, W, USDT), [id(W)]: sol(2000000000n) })[id(k)] ?? null), { slot: 1 }),
    simulate: async (_, a) => ({ err: null, logs: [], accounts: a.map((k) => ({ [id(inAta)]: tok(4000000000n, W, USDC), [id(outAta)]: tok(delivered, W, USDT), [id(W)]: sol(1999995000n) })[id(k)] ?? null) }),
  };
  const v = await J.balanceGuard(r, ctx, J.minOut({ outAmount: "900000000", slippageBps: 300 }), 5000000n, [leg.ix.swap], "900000000");
  try { await v(new Uint8Array(1)); return "accepted"; } catch (e) { return e.message; }
};
ok(/clearly more arriving than Jupiter quoted/.test(await guard(999000000n)), "a quote lowered by about 10% is refused when the simulation delivers 11% more");
ok((await guard(905000000n)) === "accepted", "a normal small price move in the user's favour is accepted");
ok(/less of the output token/.test(await guard(800000000n)), "less than the minimum is still refused");

console.log("token accounts found even past the RPC's list");
const hidden = T.ata(W, pubkey("So11111111111111111111111111111111111111112"), T.TOKEN22);
accounts[id(hidden)] = tok(5n, W, USDC);
const badMetas = [...metas, [hidden, false, true]];
globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => String(url).includes("/quote")
  ? { inputMint: id(USDC), outputMint: id(USDT), inAmount: ctx.amount.toString(), outAmount: quoteOut.toString(), otherAmountThreshold: "0", swapMode: "ExactIn", slippageBps: slip, routePlan: [{ swapInfo: { label: "Whirlpool" } }] }
  : { setupInstructions: [], swapInstruction: { programId: id(J.JUP), accounts: badMetas.map(([k, s, w]) => ({ pubkey: id(k), isSigner: s, isWritable: w })), data: b64(swapData(ctx.amount, quoteOut, slip)) }, addressLookupTableAddresses: [] } });
let refusedHidden = "";
try { await J.buildLeg(rpc, session, id(USDC), id(USDT), ctx.amount, slip, { mints: new Map() }); } catch (e) { refusedHidden = e.message; }
ok(/another of the wallet's token accounts/.test(refusedHidden), "a wallet token account the RPC did not list is still kept away from pools");

console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
