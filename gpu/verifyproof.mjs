import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as QV from "../web/lib/quantum.js";
import * as L from "../web/lib/legacy.js";
import * as S from "../web/lib/script.js";

const dir = process.argv[2] || "proof/quantum-regtest";
const read = (f) => L.parseTx(L.unhex(readFileSync(join(dir, f), "utf8").trim()));
const funding = read("funding.hex"), w = read("withdrawal.hex");
const fundingTxid = QV.txid(funding);
const prev = w.ins[0];
if (L.hex(Uint8Array.from(prev.txid).reverse()) !== fundingTxid) throw new Error("the withdrawal does not spend the funding transaction");
const out = funding.outs[prev.vout];
if (prev.witness && prev.witness.length) {
  const flags = S.CONSENSUS | S.F.WITNESS_PUBKEYTYPE | S.F.NULLFAIL | S.F.STRICTENC | S.F.LOW_S | S.F.MINIMALDATA | S.F.CLEANSTACK;
  const r = S.verifyScript(new Uint8Array(0), out.script, flags, { tx: w, index: 0, amount: out.value, witness: prev.witness });
  if (!r.ok) throw new Error(`the withdrawal fails Bitcoin's rules (${r.error})`);
  console.log(`funding ${fundingTxid}, vault output ${prev.vout}: P2WSH, ${out.value} sats, witness script ${prev.witness.at(-1).length} bytes`);
  console.log(`withdrawal ${QV.txid(w)} passes the consensus and relay script rules (${L.serializeWitness(w).length} bytes with witness)`);
} else {
  QV.checkWithdrawal(w, out.script);
  console.log(`funding ${fundingTxid}, vault output ${prev.vout}: ${out.script.length}-byte bare script`);
  console.log(`withdrawal ${QV.txid(w)} passes the consensus script rules (${QV.rawHex(w).length / 2} bytes)`);
}
