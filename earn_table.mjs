import { readFileSync, writeFileSync, existsSync, chmodSync } from "node:fs";
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign } from "node:crypto";
import * as E from "./web/lib/earn.js";
import { Rpc, b58encode, findPda, concat, u32, u64, SYSTEM, compact, pubkey } from "./web/lib/solana.js";

const KEY = `${process.env.HOME}/.opeq-earn-table-key`;
const rpcUrl = () => (existsSync(`${process.env.HOME}/.opeq-rpc`) ? readFileSync(`${process.env.HOME}/.opeq-rpc`, "utf8").trim() : "https://api.mainnet-beta.solana.com");
const [cmd, arg] = process.argv.slice(2);

function loadKey() {
  if (!existsSync(KEY)) throw new Error(`no key at ${KEY}; run: node earn_table.mjs key`);
  const priv = createPrivateKey({ key: Buffer.from(readFileSync(KEY, "utf8").trim(), "hex"), format: "der", type: "pkcs8" });
  const pub = new Uint8Array(createPublicKey(priv).export({ format: "der", type: "spki" }).subarray(-32));
  return { priv, pub };
}

function legacyTx(payer, ixs, blockhash, priv) {
  const keys = [{ k: payer, s: true, w: true }];
  const find = (k) => keys.find((x) => b58encode(x.k) === b58encode(k));
  for (const [prog, metas] of ixs) {
    for (const [k, s, w] of metas) { const f = find(k); if (f) { f.s ||= s; f.w ||= w; } else keys.push({ k, s, w }); }
    if (!find(prog)) keys.push({ k: prog, s: false, w: false });
  }
  const rank = (x) => (x.s ? 0 : 2) + (x.w ? 0 : 1);
  const ordered = [keys[0], ...keys.slice(1).sort((a, b) => rank(a) - rank(b))];
  const nsig = ordered.filter((x) => x.s).length;
  const idx = (k) => ordered.findIndex((x) => b58encode(x.k) === b58encode(k));
  const body = [new Uint8Array([nsig, ordered.filter((x) => x.s && !x.w).length, ordered.filter((x) => !x.s && !x.w).length]), new Uint8Array(compact(ordered.length)), ...ordered.map((x) => x.k), blockhash, new Uint8Array(compact(ixs.length))];
  for (const [prog, metas, data] of ixs) body.push(new Uint8Array([idx(prog), ...compact(metas.length), ...metas.map((m) => idx(m[0])), ...compact(data.length)]), data);
  const message = concat(...body);
  if (nsig !== 1) throw new Error("only the table key may sign");
  return concat(new Uint8Array([1]), new Uint8Array(sign(null, message, priv)), message);
}

async function send(rpc, label, ixs, key) {
  const bh = await rpc.blockhash();
  const tx = legacyTx(key.pub, ixs, bh.hash || bh, key.priv);
  const sig = await rpc.sendRaw(tx);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = await rpc.status(sig);
    if (st && st.err) throw new Error(`${label} failed: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) { console.log(`${label}: ${sig}`); return sig; }
  }
  throw new Error(`${label}: not confirmed in two minutes (${sig}); check it before running again`);
}

async function entries(rpc) {
  for (const name of Object.keys(E.ASSETS)) await E.context(rpc, name);
  return E.tableEntries();
}

if (cmd === "key") {
  if (existsSync(KEY)) { console.log(`key exists: ${b58encode(loadKey().pub)}`); process.exit(0); }
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(KEY, privateKey.export({ format: "der", type: "pkcs8" }).toString("hex") + "\n", { mode: 0o600 });
  chmodSync(KEY, 0o600);
  console.log(`new table key: ${b58encode(loadKey().pub)}\nsend it about 0.01 SOL, then: node earn_table.mjs create --send`);
} else if (cmd === "plan" || cmd === "create") {
  const rpc = new Rpc(rpcUrl());
  const key = loadKey();
  const list = await entries(rpc);
  list.forEach((k, i) => console.log(`${String(i).padStart(2)} ${b58encode(k)}`));
  const tip = await rpc.call("getSlot", [{ commitment: "finalized" }]);
  const blocks = await rpc.call("getBlocks", [tip - 60, tip - 20, { commitment: "finalized" }]);
  if (!Array.isArray(blocks) || !blocks.length) throw new Error("could not find a recent block slot");
  const slot = blocks[blocks.length - 1];
  const { key: table, bump } = findPda([key.pub, u64(BigInt(slot))], E.TABLE_PROGRAM);
  const bal = BigInt(await rpc.balance(key.pub));
  console.log(`table key ${b58encode(key.pub)} holds ${Number(bal) / 1e9} SOL; the table would be ${b58encode(table)}`);
  if (cmd === "plan" || !process.argv.includes("--send")) { console.log("dry run: nothing sent. Add --send to create, fill and freeze it."); process.exit(0); }
  if (bal < 8000000n) throw new Error("the table key needs about 0.01 SOL first");
  const meta = (w = true) => [[table, false, true], [key.pub, true, false], ...(w ? [[key.pub, true, true], [SYSTEM, false, false]] : [])];
  await send(rpc, "create", [[E.TABLE_PROGRAM, meta(), concat(u32(0), u64(BigInt(slot)), new Uint8Array([bump]))]], key);
  await send(rpc, "extend", [[E.TABLE_PROGRAM, meta(), concat(u32(2), u64(BigInt(list.length)), ...list)]], key);
  await send(rpc, "freeze", [[E.TABLE_PROGRAM, meta(false), u32(1)]], key);
  console.log(`\nEarn lookup table: ${b58encode(table)}\ncheck it: node earn_table.mjs verify ${b58encode(table)}`);
} else if (cmd === "resume") {
  const rpc = new Rpc(rpcUrl());
  const key = loadKey();
  const table = pubkey(arg);
  const acc = await rpc.account(table);
  if (!acc || b58encode(acc.owner) !== b58encode(E.TABLE_PROGRAM)) throw new Error("that address is not a lookup table");
  const t = E.parseTable(acc.data);
  if (t.frozen) { console.log("already frozen; check it: node earn_table.mjs verify " + arg); process.exit(0); }
  if (!t.authority || b58encode(t.authority) !== b58encode(key.pub)) throw new Error("this table belongs to another key");
  const list = await entries(rpc);
  const empty = t.addresses.length === 0;
  const right = t.addresses.length === list.length && list.every((k, i) => b58encode(k) === b58encode(t.addresses[i]));
  if (!empty && !right) throw new Error("this table holds other addresses; create a new one instead");
  console.log(empty ? `will fill it with ${list.length} addresses, then freeze it` : "filled already; will freeze it");
  if (!process.argv.includes("--send")) { console.log("dry run: nothing sent. Add --send."); process.exit(0); }
  const meta = (w = true) => [[table, false, true], [key.pub, true, false], ...(w ? [[key.pub, true, true], [SYSTEM, false, false]] : [])];
  if (empty) await send(rpc, "extend", [[E.TABLE_PROGRAM, meta(), concat(u32(2), u64(BigInt(list.length)), ...list)]], key);
  await send(rpc, "freeze", [[E.TABLE_PROGRAM, meta(false), u32(1)]], key);
  console.log(`\nEarn lookup table: ${arg}\ncheck it: node earn_table.mjs verify ${arg}`);
} else if (cmd === "verify") {
  const rpc = new Rpc(rpcUrl());
  E.setTable(arg);
  const t = await E.table(rpc);
  console.log(`ok: ${b58encode(t.key)} is frozen and holds exactly the ${t.addresses.length} expected Jupiter Lend accounts`);
} else {
  console.log("node earn_table.mjs key | plan | create [--send] | resume <table> [--send] | verify <table>");
}
