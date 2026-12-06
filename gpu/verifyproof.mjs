import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";

const dir = process.argv[2] || "proof/quantum-regtest";
const read = (f) => L.parseTx(L.unhex(readFileSync(join(dir, f), "utf8").trim()));
const funding = read("funding.hex"), w = read("withdrawal.hex");
const fundingTxid = QV.txid(funding);
const prev = w.ins[0];
if (L.hex(Uint8Array.from(prev.txid).reverse()) !== fundingTxid) throw new Error("the withdrawal does not spend the funding transaction");
const vaultScript = funding.outs[prev.vout].script;
QV.checkWithdrawal(w, vaultScript);
console.log(`funding ${fundingTxid}, vault output ${prev.vout}: ${vaultScript.length}-byte bare script`);
console.log(`withdrawal ${QV.txid(w)} passes the consensus script rules (${QV.rawHex(w).length / 2} bytes)`);
