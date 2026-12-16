import * as U from "./lib/uniswap.js";
import { ASSETS as BRIDGED } from "./lib/relay.js";
import { bytesToHex } from "./lib/evmtx.js";
import { formatUnits as fu, EXEC_GAS } from "./lib/evmwallet.js";
import { balRow, held } from "./balrow.js";
import * as HS from "./lib/hoodstocks.js";

const formatUnits = (v, d) => fu(v, d, Math.min(d, 8));

const FRESH_S = 60;
const LOOKS_PINNED = ["ETH", "WETH", "USDC", "USDG", "USDT", "DAI", "WBTC", "BNB", "WBNB", "HYPE", "WHYPE"];
const PUBLIC_MEMPOOL = { 1: "Ethereum", 56: "BNB Chain" };
const RWA_CONSENT = "opeq:rwa-consent-v2";
const consented = () => { try { return localStorage.getItem(RWA_CONSENT) === "1"; } catch { return false; } };
const usd = (v) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function amountOf(text, decimals) {
  const t = String(text).trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("enter an amount like 0.05");
  const [i, f = ""] = t.split(".");
  if (f.length > decimals) throw new Error(`at most ${decimals} decimals`);
  const v = BigInt(i) * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
  if (v <= 0n) throw new Error("enter an amount above zero");
  return v;
}

function slipOf(sel) {
  const v = Number(sel.value);
  return [50, 100, 300].includes(v) ? v : 100;
}

export function initEvmSwap(ctx) {
  const $ = ctx.$;
  const names = new Map();
  let mode = "tokens";
  const rwaOn = (c) => !!c && c.id === HS.CHAIN;

  async function info(c, t) {
    if (t === U.ETH) return { address: U.ETH, symbol: c.chain.symbol, decimals: 18, balance: (await c.status()).bal, pinned: true };
    const st = c.id === HS.CHAIN ? HS.stockOf(t) : null;
    if (st) return { address: st.address, symbol: st.symbol, decimals: 18, balance: await c.tokenBalance(t), pinned: true, stock: st };
    const m = await c.token(t);
    names.set(`${c.id}:${t}`, m.symbol);
    const pinned = t === U.UNI[c.id].stable;
    return { address: m.address, symbol: pinned ? U.UNI[c.id].stableSymbol : m.symbol, decimals: m.decimals, balance: await c.tokenBalance(t), pinned };
  }

  async function choices(c) {
    const out = [[U.ETH, c.chain.symbol]];
    const u = U.UNI[c.id].stable;
    if (u) out.push([u, U.UNI[c.id].stableSymbol]);
    if (rwaOn(c) && mode === "rwa") { for (const s of HS.STOCKS) out.push([s.address, `${s.symbol}, ${s.name}`]); return out; }
    for (const a of await ctx.tokens()) if (a !== u && a !== U.UNI[c.id].weth) {
      const st = c.id === HS.CHAIN ? HS.stockOf(a) : null;
      if (st) { out.push([st.address, `${st.symbol}, ${st.name}`]); continue; }
      const n = names.get(`${c.id}:${a}`);
      out.push([a, `${n ? n + " " : ""}${a.slice(0, 6)}…${a.slice(-4)} (unverified)`]);
    }
    return out;
  }

  function fill(sel, items, prefer) {
    const prev = sel.value || prefer;
    sel.textContent = "";
    for (const [v, t] of items) { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.append(o); }
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }

  const paintMode = (c) => {
    if (!rwaOn(c)) mode = "tokens";
    if ($("es-mode")) {
      ctx.hide("es-mode", !rwaOn(c));
      for (const b of $("es-mode").querySelectorAll("button")) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
    }
    if ($("es-rwa")) ctx.hide("es-rwa", mode !== "rwa");
    if ($("es-consent")) ctx.hide("es-consent", mode !== "rwa" || consented());
  };

  const paint = async () => {
    const c = ctx.chain();
    paintMode(c);
    if (!c || !U.supported(c.id)) { ctx.hide("e-sw", true); return; }
    const items = await choices(c);
    if (c !== ctx.chain()) return;
    const none = items.length < 2;
    ctx.hide("es-none", !none);
    ctx.hide("es-form", none);
    if (none) {
      $("es-none").textContent = `There is no token to swap ${c.chain.symbol} for on ${c.chain.name} yet. Add a token's contract under Tokens, Add a token, and it shows up here.`;
      return;
    }
    if (!$("es-slip").dataset.touched) $("es-slip").value = PUBLIC_MEMPOOL[c.id] ? "50" : "100";
    fill($("es-in"), items, U.ETH);
    fill($("es-out"), items, mode === "rwa" ? HS.STOCKS[0].address : items[1][0]);
    if ($("es-in").value === $("es-out").value) $("es-out").value = items.find(([v]) => v !== $("es-in").value)[0];
    await showBal();
  };

  const showBal = balRow($("es-amt"), async () => {
    const c = ctx.chain(), tin = $("es-in").value;
    if (!c || !tin) return null;
    const a = await info(c, tin);
    return c === ctx.chain() && tin === $("es-in").value ? held(a.balance, a.decimals, a.symbol) : null;
  }, [$("es-in")]);
  ctx.onChain(() => { paint().catch(() => {}); });
  if ($("es-mode")) for (const b of $("es-mode").querySelectorAll("button")) b.addEventListener("click", () => {
    if (mode === b.dataset.mode) return;
    mode = b.dataset.mode === "rwa" ? "rwa" : "tokens";
    $("es-in").value = ""; $("es-out").value = "";
    paint().catch(() => {});
  });
  if ($("es-rwa-ok")) $("es-rwa-ok").addEventListener("change", () => {
    if (!$("es-rwa-ok").checked) return;
    try { localStorage.setItem(RWA_CONSENT, "1"); } catch {}
    paintMode(ctx.chain());
  });
  $("es-slip").addEventListener("change", () => { $("es-slip").dataset.touched = "1"; });
  $("es-flip").addEventListener("click", () => { const a = $("es-in").value; $("es-in").value = $("es-out").value; $("es-out").value = a; showBal(); });

  const sources = (c) => [c.rpc, c.check];
  const caller = (src, block = "latest") => async (to, data) => await src.ethCall(to, bytesToHex(data), block);

  async function commonBlock(c) {
    const ns = await Promise.all(sources(c).map(async (src) => BigInt(await src.call("eth_blockNumber"))));
    return "0x" + ns.reduce((m, v) => (v < m ? v : m)).toString(16);
  }

  async function bestPrice(c, tin, tout, amount) {
    for (let attempt = 0; ; attempt++) {
      const block = await commonBlock(c);
      const quotes = await Promise.all(sources(c).map((src) => U.quoteAll(c.id, tin, tout, amount, caller(src, block))));
      try { return { best: U.pickBest(...quotes), block }; }
      catch (e) { if (!(e instanceof U.Disagree) || attempt >= 1) throw e; await new Promise((r) => setTimeout(r, 1500)); }
    }
  }

  async function simulate(c, calls, tout, min) {
    const runs = await Promise.all(sources(c).map(async (src) => {
      try { return U.decodeSim(await src.call("eth_call", U.simParams(c.account, calls, tout, "latest", c.feeAddress))); } catch { return null; }
    }));
    if (runs.some((r) => !r)) throw new Error("a test run of this swap did not get an answer from both network sources. Nothing was signed; try again in a moment");
    for (const r of runs) {
      if (!r.ok) throw new Error("a test run of this swap fails right now: the price may have moved past your limit, or one of the tokens blocks or taxes transfers. Nothing was signed");
      if (r.after - r.before < min) throw new Error("a test run of this swap delivers less than the minimum to your account, so the token takes a fee on transfer or the price moved. Nothing was signed");
    }
    const gas = runs.reduce((m, r) => (r.gas > m ? r.gas : m), 0n);
    const got = runs.reduce((m, r) => (r.after - r.before > m ? r.after - r.before : m), 0n);
    return { gas, got };
  }

  $("es-go").addEventListener("click", () => ctx.guard(async () => {
    $("es-st").textContent = "";
    const c = ctx.chain();
    if (!c) throw new Error("open a network first");
    if (!U.supported(c.id)) throw new Error("swaps are not available on this network");
    if (!c.check) throw new Error("swaps need a second network source, and this network has none. Nothing was signed");
    const s = await c.status();
    if (s.state !== "ready") throw new Error("set up this network first");
    const tin = $("es-in").value, tout = $("es-out").value;
    if (tin === tout) throw new Error("pick two different tokens");
    const cfg = U.UNI[c.id];
    if ((tin === U.ETH && tout === cfg.weth) || (tout === U.ETH && tin === cfg.weth)) throw new Error(`${c.chain.symbol} and W${c.chain.symbol} are the same coin; wrapping and unwrapping is not a swap`);
    const [a, b] = await Promise.all([info(c, tin), info(c, tout)]);
    if (b.stock && !consented()) {
      ctx.hide("es-rwa", false); ctx.hide("es-consent", false);
      throw new Error("Before you buy tokenized stocks, tick the box above to confirm that you are not a US person and may hold them where you live");
    }
    const facts = new Map();
    for (const t of [a, b]) if (t.stock) {
      const runs = await Promise.all(sources(c).map((src) => HS.stockFacts(t.address, c.account, caller(src), (x) => src.code(x))));
      const f = { codeOk: runs.every((r) => r.codeOk), paused: runs.some((r) => r.paused), blocked: runs.some((r) => r.blocked), multiplier: runs[0].multiplier };
      const why = HS.blockReason(t.symbol, f);
      if (why) throw new Error(why);
      facts.set(t.address, f);
    }
    const amount = amountOf($("es-amt").value, a.decimals);
    if (a.balance === null || a.balance < amount) throw new Error(`not enough ${a.symbol}: the account holds ${a.balance === null ? "an unknown amount" : formatUnits(a.balance, a.decimals)}`);
    const slip = slipOf($("es-slip"));
    $("es-st").textContent = "Getting a price from Uniswap and testing the swap…";
    let best, min, calls, test, deadline, impact = null;
    try {
      for (const src of sources(c)) await U.checkContracts(c.id, (x) => src.code(x), caller(src));
      const priced = await bestPrice(c, tin, tout, amount);
      best = priced.best;
      min = U.minOut(best.out, slip);
      deadline = BigInt(await c.clock()) + BigInt(U.DEADLINE_S[c.id]);
      calls = U.swapCalls({ chainId: c.id, account: c.account, tokenIn: tin, tokenOut: tout, amountIn: amount, amountOutMin: min, route: best.route, deadline });
      test = await simulate(c, calls, tout, min);
      if (test.got * 10000n > best.out * (10000n + U.AGREE_BPS)) throw new Error("the test run delivers clearly more than both network sources quoted, so one of them may be lowering the price. Nothing was signed");
      const refIn = amount / 1000n;
      if (refIn > 0n) {
        for (let t = 0; t < 2 && impact === null; t++) {
          try { const r = await U.quoteAll(c.id, tin, tout, refIn, caller(c.rpc, priced.block)); const hit = r.find((x) => x.route === best.route || JSON.stringify(x.route) === JSON.stringify(best.route)); impact = hit && hit.out ? U.impactBps(best.out, amount, hit.out, refIn) : null; } catch { impact = null; }
        }
      }
    } finally { $("es-st").textContent = ""; }
    let gap = null, pay = null, get = null;
    if (a.stock || b.stock) {
      const feedOf = (t) => { const x = String(t.address).toLowerCase(); return x === U.ETH || x === cfg.weth ? HS.ETH_FEED : x === cfg.stable ? HS.USDG_FEED : t.stock ? t.stock.feed : null; };
      const missing = [a, b].find((t) => !feedOf(t));
      if (missing && b.stock) throw new Error(`buy stock tokens with ${c.chain.symbol}, ${cfg.stableSymbol} or another stock token, so the wallet can check the price against Chainlink. Nothing was signed`);
      const now = Number(await c.clock());
      const value = async (t, amt, worst) => {
        const f = feedOf(t);
        if (!f) return null;
        const ps = await Promise.all(sources(c).map((src) => HS.feedPrice(f, caller(src), now)));
        if (ps.some((p) => !p)) return null;
        const price = worst(...ps.map((p) => p.price));
        return { usd: (Number(amt) / 10 ** t.decimals) * price, fresh: ps.every((p) => p.fresh) };
      };
      let failed = false;
      for (let t = 0; t < 2; t++) {
        try { [pay, get] = await Promise.all([value(a, amount, Math.max), value(b, best.out, Math.min)]); failed = false; break; } catch { failed = true; pay = get = null; }
      }
      if (failed && b.stock) throw new Error("the wallet could not read Chainlink's price for these tokens from both network sources, so it cannot check this price. Nothing was signed; try again in a moment");
      gap = pay && get ? HS.valueGap(pay.usd, get.usd, pay.fresh && get.fresh) : { level: missing ? "nofeed" : "unknown", bps: null };
      if (gap.level === "refuse" && b.stock) throw new Error(`this swap pays about ${(gap.bps / 100).toFixed(1)}% less than the market value Chainlink reports for these tokens, so the pool price is off. Nothing was signed`);
    }
    const quotedAt = Date.now();
    const inner = (test.gas * 13n) / 10n + 30000n;
    const top = await c.topupPlan(tin === U.ETH ? amount : 0n);
    const sym = (t) => t === cfg.weth ? (tin === U.ETH || tout === U.ETH ? c.chain.symbol : `W${c.chain.symbol}`) : t === tin ? (a.pinned ? a.symbol : `${a.symbol} (added)`) : t === tout ? (b.pinned ? b.symbol : `${b.symbol} (added)`) : `${t.slice(0, 6)}…`;
    const rows = [
      ["You pay", `${formatUnits(amount, a.decimals)} ${a.symbol}`],
      ["You receive, about", `${formatUnits(best.out, b.decimals)} ${b.symbol}`],
      ["At least", `${formatUnits(min, b.decimals)} ${b.symbol}`],
      ["Route", `Uniswap: ${U.routeText(best.route, sym)}`],
    ];
    if (impact !== null && impact >= 10n) rows.push(["Price impact", `${(Number(impact) / 100).toFixed(2)}%`]);
    if (pay && get) rows.push(["Market value (Chainlink)", `${usd(pay.usd)} for ${usd(get.usd)}`]);
    if (!a.pinned) rows.push([`${a.symbol} contract`, a.address, true]);
    if (!b.pinned) rows.push([`${b.symbol} contract`, b.address, true]);
    rows.push(["Network fee", await ctx.feeText(EXEC_GAS + inner)]);
    const notes = [
      { text: "Signed with one quantum-resistant one-time key. The wallet builds the swap itself and tested it on both network sources just now. The tokens come straight back to this account, and if Uniswap would pay out less than the minimum, the whole swap is undone." },
    ];
    if (impact !== null && impact >= 1500n) notes.push({ text: `This swap moves the pool's price by ${(Number(impact) / 100).toFixed(1)}%: the pool is too small for this amount and you would lose a large part of the value. Swap a much smaller amount.`, warn: true });
    else if (impact !== null && impact >= 300n) notes.push({ text: `This swap moves the pool's price by ${(Number(impact) / 100).toFixed(1)}%, so you get a noticeably worse rate than the market. Consider a smaller amount.`, warn: true });
    if (impact === null) notes.push({ text: "The wallet could not measure how much this swap moves the pool's price. On a small pool a large amount can get a much worse rate than the market; compare the amount you receive with the market price before you swap.", warn: true });
    if (gap && (gap.level === "warn" || gap.level === "refuse")) notes.push({ text: `You get about ${(gap.bps / 100).toFixed(1)}% less than the last market value Chainlink reports, more than the usual pool fee. On weekends and holidays the pool keeps trading while that price stays at the last close, so the gap can be real news. Consider a smaller amount.`, warn: true });
    if (gap && gap.level === "unknown") notes.push({ text: pay && get ? "Chainlink's last price for these tokens is more than four days old, so the wallet cannot compare. Check the amount you receive against the market price before you swap." : "The wallet could not read Chainlink's price for these tokens just now. Check the amount you receive against the market price before you swap.", warn: true });
    if (gap && gap.level === "nofeed") notes.push({ text: "One side of this swap has no Chainlink price, so the wallet cannot compare it with the market. Check the amount you receive before you swap.", warn: true });
    for (const t of [a, b]) if (t.stock) notes.push(...HS.stockNotes(t.stock, facts.get(t.address)));
    if (PUBLIC_MEMPOOL[c.id]) notes.push({ text: `On ${PUBLIC_MEMPOOL[c.id]}, swaps are visible in the public mempool before they land, and bots can push the price toward your minimum. A small price limit keeps that cost small.` });
    if (tin !== U.ETH) notes.push({ text: `This lets Uniswap's router take exactly ${formatUnits(amount, a.decimals)} ${a.symbol} for this swap and sets that permission back to zero in the same transaction.` });
    for (const t of [a, b]) if (!t.pinned) {
      const bridged = BRIDGED[c.id] && BRIDGED[c.id].usdc && BRIDGED[c.id].usdc.address === t.address.toLowerCase();
      if (bridged) notes.push({ text: `${t.symbol} at this address is the USDC the bridge uses on ${c.chain.name}. Swaps with it go through whatever Uniswap pool it has, which can be small.` });
      else if (LOOKS_PINNED.includes(t.symbol.toUpperCase()) || (c.id === HS.CHAIN && HS.STOCKS.some((x) => x.symbol === t.symbol.toUpperCase().replace(/^X|X$/, ""))) || t.symbol.toUpperCase() === c.chain.symbol.toUpperCase()) notes.push({ text: `This token calls itself ${t.symbol} but it is not the ${t.symbol} this wallet knows. Anyone can create a token with any name. Do not swap unless you are sure of the contract address.`, warn: true });
      else notes.push({ text: `${t.symbol} is a token you added. Anyone can create a token with any name, and some tokens take a fee on every transfer, behave differently on chain than in the test run, or can't be sold later; with those you can receive less than the minimum shown. Check the contract address.`, warn: true });
    }
    if (top) notes.push({ text: `Your gas key is running low, so this transaction also moves ${formatUnits(top, 18)} ${c.chain.symbol} from your account to it for future network fees.` });
    if (!(await ctx.ask({ ...ctx.tag(), title: `Swap ${formatUnits(amount, a.decimals)} ${a.symbol} for ${b.symbol}`, rows, notes }, "Swap"))) return;
    if (ctx.chain() !== c) throw new Error("the network changed. Nothing was signed");
    if (Date.now() - quotedAt > FRESH_S * 1000) throw new Error("this price is more than a minute old. Nothing was signed; review the swap again");
    const now = await info(c, tin);
    if (now.balance === null || now.balance < amount + (tin === U.ETH ? top : 0n)) throw new Error("the balance changed after you confirmed. Nothing was signed");
    $("es-st").textContent = "Testing the swap again…";
    let again;
    try { again = await simulate(c, calls, tout, min); } finally { $("es-st").textContent = ""; }
    const inner2 = (again.gas * 13n) / 10n + 30000n;
    if (inner2 > inner) throw new Error("the swap now needs more gas than the fee you confirmed. Nothing was signed; review it again");
    if (top) calls.push({ to: c.feeAddress, value: top, data: new Uint8Array(0) });
    ctx.log(`swap ${formatUnits(amount, a.decimals)} ${a.symbol} for at least ${formatUnits(min, b.decimals)} ${b.symbol} on Uniswap`);
    const res = await c.execute(calls, (h) => ctx.last("Swap sent.", h), false, {
      maxInner: inner, inner, deadline,
      settled: async () => BigInt(await c.clock()) > deadline,
      settledText: "The swap's time limit has passed, so it can never go through now",
    });
    ctx.last("Swap confirmed.", res.hash);
    if (b.stock && ctx.addToken && !(await ctx.addToken(c, b.address))) ctx.ok(`swap done. Your token list is full, so add ${b.symbol} (${b.address}) under Tokens to see its balance`);
    ctx.ok("swap done");
    $("es-amt").value = "";
    await ctx.refreshMain();
  }));
}
