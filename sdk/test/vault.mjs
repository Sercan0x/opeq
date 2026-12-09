import { BitcoinWallet, cpuSolver, webgpuSolver } from "../bitcoin.js";
import { MemoryStore } from "../src/lib/vaultstore.js";
import { newWords } from "../index.js";
import * as B from "../src/lib/bitcoin.js";
import * as L from "../src/lib/legacy.js";
import * as S from "../src/lib/script.js";
import { txid as txidOf } from "../src/lib/quantum.js";

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const throws = async (f, re, m) => { try { await f(); ok(false, m); } catch (e) { ok(!re || re.test(e.message), `${m} (${e.message})`); } };
const words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art";
const NET = "signet";

function chain() {
  const st = { outs: new Map(), funded: new Map(), txs: new Map(), conf: new Set(), spent: new Set(), fee: 2, refuse: null, sent: [] };
  const addOut = (txid, vout, script, value, confirmed) => {
    const k = B.hex(script);
    st.funded.set(k, (st.funded.get(k) || 0) + 1);
    st.outs.set(`${txid}:${vout}`, { txid, vout, script: k, value, confirmed });
  };
  const api = {
    st, pace: 0,
    fund(address, value) {
      const script = B.outputScript(address, NET);
      const tx = { version: 2, locktime: 0, ins: [{ txid: crypto.getRandomValues(new Uint8Array(32)), vout: 0, scriptSig: new Uint8Array(0), sequence: 0xffffffff, witness: [] }], outs: [{ value, script }] };
      const id = txidOf(tx);
      st.txs.set(id, L.hex(L.serializeLegacy(tx)));
      st.conf.add(id);
      addOut(id, 0, script, value, true);
      return id;
    },
    mine() { for (const id of st.txs.keys()) st.conf.add(id); for (const o of st.outs.values()) o.confirmed = true; },
    async address(a) { const k = B.hex(B.outputScript(a, NET)); return { funded: st.funded.get(k) || 0, spent: 0, balance: 0n, complete: true }; },
    async coins(a) { const k = B.hex(B.outputScript(a, NET)); return { coins: [...st.outs.values()].filter((o) => o.script === k).map((o) => ({ txid: o.txid, vout: o.vout, value: o.value, confirmed: o.confirmed })), agreed: true, complete: true }; },
    async utxos(a) { return (await this.coins(a)).coins; },
    async txHex(id) { if (!st.txs.has(id)) throw Object.assign(new Error("unknown tx"), { status: 404 }); return st.txs.get(id); },
    async feeRate() { return st.fee; },
    async broadcast(hex) {
      if (st.refuse) throw Object.assign(new Error(st.refuse), { refused: true });
      const tx = L.parseTx(L.unhex(hex));
      const id = txidOf(tx);
      tx.ins.forEach((inp, i) => {
        const key = `${L.hex(inp.txid.slice().reverse())}:${inp.vout}`;
        const prev = st.outs.get(key);
        if (!prev) throw new Error(`missing input ${key}`);
        const r = S.verifyScript(inp.scriptSig, L.unhex(prev.script), S.CONSENSUS, { tx, index: i, amount: prev.value, witness: inp.witness });
        if (!r.ok) throw new Error(`input ${i} fails the script check: ${r.error}`);
      });
      for (const inp of tx.ins) { const key = `${L.hex(inp.txid.slice().reverse())}:${inp.vout}`; st.outs.delete(key); st.spent.add(key); }
      tx.outs.forEach((o, v) => addOut(id, v, o.script, o.value, false));
      st.txs.set(id, hex);
      st.sent.push(id);
      return id;
    },
    async status(id, strict) { return st.txs.has(id) ? { known: true, confirmed: st.conf.has(id) } : { known: false, definite: true }; },
    async outspent(txid, vout) { return st.spent.has(`${txid}:${vout}`); },
  };
  return api;
}

const api = chain();
const store = new MemoryStore();
const blockRoot = async () => B.hex(new Uint8Array(32));
let w = await BitcoinWallet.open(words, { network: NET, store, api, blockRoot });
await w.scan();
const recv = w.receiveAddress();
api.fund(recv, 300000n);
await w.scan();
ok((await w.vaults()).length === 0, "a new wallet has no vaults");

await throws(() => w.prepareVault({ amount: 100000, parts: 1, level: "huge" }), /level must be/, "an unknown level is refused");
await throws(() => w.prepareVault({ amount: 100000, parts: 11, level: "unit" }), /parts must be/, "more than 10 parts is refused");
await throws(() => w.prepareVault({ amount: 0, parts: 1, level: "unit" }), /out of range|whole number/, "a zero amount is refused");
await throws(() => w.solveVault("x", {}), /pass a solver/, "solving needs a solver");

const v = await w.prepareVault({ amount: 100000, parts: 2, level: "unit" });
ok(v.status === "solving" && v.parts.length === 2 && v.parts.every((p) => p.state === "unsolved") && v.level === "unit", "prepareVault sets up a two-part vault waiting to be solved");
ok(v.total === 100000n && v.parts[0].fee === 2200n && v.parts[0].receive === 47800n, "each part carries its own withdrawal fee at the fee rate");
await throws(() => w.send(B.segwitEncode("tb", 0, new Uint8Array(20).fill(9)), 250000), /no confirmed bitcoin|insufficient|not enough/i, "coins held for the vault cannot be spent by a normal send");
await throws(() => w.lockVault(v.id), /solve every part/, "an unsolved vault cannot be locked");

let progressed = false;
const solved = await w.solveVault(v.id, { solver: cpuSolver({ batch: 300 }), onProgress: () => { progressed = true; } });
ok(solved.status === "sealed" && solved.parts.every((p) => p.state === "solved") && solved.sealed, "solveVault solves, checks and seals every part on the CPU");
ok(progressed, "progress is reported while solving");

const backup = await w.exportVault(v.id);
ok(typeof backup === "string" && backup.includes("OPEQ quantum vault backup v1") && !backup.includes(words.split(" ")[0] + " " + words.split(" ")[1]), "exportVault writes the extension's backup format without the words");
const parsed = JSON.parse(backup);
ok(!("solved" in parsed.record) && !("progress" in parsed.record) && parsed.record.kit, "the backup holds the sealed kit, not loose solved parts");

const lock = await w.lockVault(v.id);
ok(lock.txid === v.id && api.st.sent.includes(v.id), "lockVault sends the exact funding transaction the parts were solved for");
api.mine();
const out0 = await w.takeOut(v.id, 0);
ok(api.st.sent.includes(out0.txid) && out0.amount === 47800n, "takeOut sends part 0, valid under Bitcoin's script rules, to the wallet's own address");
await throws(() => w.takeOut(v.id, 0), /already taken out/, "a part cannot be taken out twice");
await throws(() => w.takeOut(v.id, 5), /part must be/, "a part number out of range is refused");
let c = await w.checkVault(v.id);
ok(c[0].state === "sent" && c[1].state === "locked", "checkVault reports the sent part as waiting and the other as locked");
api.mine();
c = await w.checkVault(v.id);
ok(c[0].state === "mined", "checkVault marks the part mined once the servers confirm it");
w.close();

const store2 = new MemoryStore();
const w2 = await BitcoinWallet.open(words, { network: NET, store: store2, api, blockRoot });
await w2.scan();
await throws(() => w2.importVault("{}"), /not an OPEQ vault backup/, "random JSON is refused");
const tampered = JSON.parse(backup); tampered.record.steps[1].hot = B.segwitEncode("tb", 0, new Uint8Array(20).fill(7));
await throws(() => w2.importVault(JSON.stringify(tampered)), /not signed|not this wallet/, "a backup whose destination was changed is refused");
const other = await BitcoinWallet.open(newWords(), { network: NET, store: new MemoryStore(), api, blockRoot });
await throws(() => other.importVault(backup), /not signed by these words/, "a backup cannot be loaded with other words");
other.close();
const imp = await w2.importVault(backup);
ok(!imp.already && imp.vault.status === "funded" && imp.vault.parts[1].state === "locked", "importVault on a second device sees the vault is locked on chain");
const out1 = await w2.takeOut(imp.vault.id, 1);
ok(api.st.sent.includes(out1.txid), "the second device takes part 1 out with nothing to solve");
await throws(() => w2.cancelVault(imp.vault.id), /locked in the vault/, "a locked vault cannot be cancelled");
w2.close();

const api3 = chain();
const store3 = new MemoryStore();
const w3 = await BitcoinWallet.open(words, { network: NET, store: store3, api: api3, blockRoot });
await w3.scan();
api3.fund(w3.receiveAddress(), 200000n);
await w3.scan();
const v3 = await w3.prepareVault({ amount: 60000, parts: 1, level: "unit" });
await w3.solveVault(v3.id, { solver: cpuSolver() });
await w3.lockVault(v3.id);
api3.mine();
w3.close();
const w4 = await BitcoinWallet.open(words, { network: NET, store: new MemoryStore(), api: api3, blockRoot });
await w4.scan();
const found = await w4.findVaults({ levels: ["unit"] });
ok(found.found.length === 1 && found.found[0].recovered && found.found[0].status === "solving", "findVaults rebuilds a locked vault from the words alone");
const re = await w4.solveVault(found.found[0].id, { solver: cpuSolver() });
ok(re.status === "funded", "a found part is solved again and ready to take out");
const t = await w4.takeOut(re.id, 0);
ok(api3.st.sent.includes(t.txid), "the found part comes out to this wallet");
w4.close();

const api5 = chain();
const w5 = await BitcoinWallet.open(words, { network: NET, store: new MemoryStore(), api: api5, blockRoot });
await w5.scan();
api5.fund(w5.receiveAddress(), 200000n);
await w5.scan();
const v5 = await w5.prepareVault({ amount: 50000, parts: 1, level: "unit", maxFeePercent: 10 });
const ctl = new AbortController(); ctl.abort();
const paused = await w5.solveVault(v5.id, { solver: cpuSolver(), signal: ctl.signal });
ok(paused.status === "solving", "an aborted solve leaves the vault waiting");
const cancelled = await w5.cancelVault(v5.id);
ok(cancelled.cancelled === v5.id && (await w5.vaults()).length === 0, "an unlocked vault can be cancelled and its coins are free again");
await throws(() => webgpuSolver(), /WebGPU is not available/, "webgpuSolver explains when WebGPU is missing");
w5.close();

const api6 = chain();
const wm = await BitcoinWallet.open(words, { network: "main", store: new MemoryStore(), api: api6, blockRoot });
await throws(() => wm.prepareVault({ amount: 100000, level: "unit" }), /test network/, "test and unit levels are refused on mainnet");
await throws(() => wm.prepareVault({ amount: 100000, level: "test" }), /test network/, "the test level is refused on mainnet");
wm.close();

import * as QVa from "../src/lib/qvault.js";
import * as M from "../src/lib/mnemonic.js";
{
  const master = M.fromWords(words);
  const file = JSON.parse(backup);
  const back = await QVa.open(file.record.kit, master);
  const good = L.parseTx(L.unhex(back.withdrawals[0].hex));
  ok(QVa.check(file.record, master, 0, good) === true, "the sealed withdrawal passes the library check");
  const late = { ...good, locktime: 0xfffffff0 };
  let msg = ""; try { QVa.check(file.record, master, 0, late); } catch (e) { msg = e.message; }
  ok(/time lock/.test(msg), "a withdrawal with a far-future time lock is refused before it could be sealed");
  const seq = { ...good, ins: [{ ...good.ins[0], sequence: 5 }] };
  msg = ""; try { QVa.check(file.record, master, 0, seq); } catch (e) { msg = e.message; }
  ok(/time lock/.test(msg), "a withdrawal with a relative time lock in its sequence is refused");
}
{
  const apiD = chain();
  const sd = new MemoryStore();
  const a = await BitcoinWallet.open(words, { network: NET, store: sd, api: apiD, blockRoot });
  await a.scan(); apiD.fund(a.receiveAddress(), 200000n); await a.scan();
  const vd = await a.prepareVault({ amount: 60000, parts: 1, level: "unit" });
  await a.solveVault(vd.id, { solver: cpuSolver() });
  const bk = await a.exportVault(vd.id);
  await a.lockVault(vd.id); apiD.mine(); a.close();
  const b = await BitcoinWallet.open(words, { network: NET, store: new MemoryStore(), api: apiD, blockRoot });
  await b.scan();
  const f = await b.findVaults({ levels: ["unit"] });
  await b.solveVault(f.found[0].id, { solver: cpuSolver() });
  const imp2 = await b.importVault(bk);
  const list = await b.vaults();
  ok(list.length === 1 && list[0].id === imp2.vault.id, "loading a backup replaces a not-yet-used record found from the words, so one coin never has two records");
  await b.takeOut(imp2.vault.id, 0);
  b.close();
  const c = await BitcoinWallet.open(words, { network: NET, store: new MemoryStore(), api: apiD, blockRoot });
  await c.scan();
  await c.importVault(bk);
  const again = await c.takeOut(imp2.vault.id, 0);
  ok(again.txid && apiD.st.sent.filter((x) => x === again.txid).length === 1, "taking out a part whose withdrawal the network already knows just records it and sends nothing new");
  c.close();
}
{
  const apiR = chain();
  const r = await BitcoinWallet.open(words, { network: NET, store: new MemoryStore(), api: apiR, blockRoot });
  await r.scan(); apiR.fund(r.receiveAddress(), 200000n); await r.scan();
  const vr = await r.prepareVault({ amount: 60000, parts: 1, level: "unit" });
  await r.solveVault(vr.id, { solver: cpuSolver() });
  apiR.st.refuse = "bad-txns";
  await throws(() => r.lockVault(vr.id), /bad-txns/, "a refused lock reports the refusal");
  apiR.st.refuse = null;
  const cx = await r.cancelVault(vr.id);
  const sum = await r.scan();
  ok(cx.cancelled && sum.balance === 200000n && sum.pending.length === 0, "after a refused lock the vault cancels without force and the coins are free at once");
  r.close();
}
{
  const apiU = chain();
  const su = new MemoryStore();
  const u = await BitcoinWallet.open(words, { network: NET, store: su, api: apiU, blockRoot });
  await u.scan(); apiU.fund(u.receiveAddress(), 200000n); await u.scan();
  const vu = await u.prepareVault({ amount: 60000, parts: 1, level: "unit" });
  u.close();
  const key = [...su.m.keys()].find((k) => String(k).startsWith("qv:"));
  if (key) {
    const recs = await su.get(key);
    delete recs.records[0].mac;
    await su.put(recs);
    const u2 = await BitcoinWallet.open(words, { network: NET, store: su, api: apiU, blockRoot });
    await throws(() => u2.solveVault(vu.id, { solver: cpuSolver() }), /not signed/, "a stored vault record with its signature removed is refused, never signed again");
    u2.close();
  } else ok(false, "found the vault record in the store");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
