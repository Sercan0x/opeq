import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { FileStore } from "../filestore.js";

let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log("ok  ", n); } else { fail++; console.log("FAIL", n); } };
const refused = async (fn, re, n) => { try { await fn(); ok(false, n + " (not refused)"); } catch (e) { ok(re.test(e.message), `${n} (${e.message.slice(0, 90)})`); } };

const dir = mkdtempSync(join(tmpdir(), "opeq-hwm-"));
const file = join(dir, createHash("sha256").update("w1").digest("hex") + ".json");
const store = await FileStore.open(dir);
await store.put({ id: "w1", epoch: 0, next_leaf: 3 });
const backup = readFileSync(file);
await store.put({ id: "w1", epoch: 0, next_leaf: 7 });
ok(readdirSync(dir).some((f) => f.endsWith(".hwm")), "saving a record also saves a key counter mark");
writeFileSync(file, backup);
await refused(() => store.get("w1"), /older than the key counter/, "a wallet record restored from an older backup is refused");
await refused(() => store.all(), /older than the key counter/, "listing the wallets refuses it too");
await store.put({ id: "w1", epoch: 1, next_leaf: 0 });
ok((await store.get("w1")).epoch === 1, "a record on a newer key tree is accepted");
await store.del("w1");
ok(!readdirSync(dir).some((f) => f.endsWith(".hwm")), "removing a wallet removes its mark");
await store.put({ id: "w1", epoch: 0, next_leaf: 2 });
ok((await store.get("w1")).next_leaf === 2, "a wallet recovered again after removal starts clean");
writeFileSync(join(dir, createHash("sha256").update("w1").digest("hex") + ".hwm"), "{bad");
await refused(() => store.get("w1"), /damaged/, "a damaged mark is refused instead of ignored");
await store.close();
rmSync(dir, { recursive: true, force: true });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
