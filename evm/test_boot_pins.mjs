import * as E from "../web/lib/evmwots.js";
import { sha256 } from "../web/lib/sha256.js";
import { createHash } from "node:crypto";

const PINS = {
  1: "c20a145d38947e686d743008bd9654268ddb87d9883e5d66bdc2dd1c2d97a303",
  8453: "2bd7819d187a6c1445c7069e264dac78854954208fb7cea4d7685ae14f44bea7",
  42161: "6df39b473e3042bf2a51fab089445baf3917417af196146a78c3f9bee9c1e7c5",
  4663: "77165006b4c3af4352f40cf255d75adb8b59097e999c2b30980a234c29c7cc89",
  57073: "a1edc0b3ad91062020670f3c3bf8809c77ddbacdacd9f7a5dc0f0ace9b8fcc56",
  56: "699a58a6aeb0742067366cf9ce6557415bf35b6e55a185279e2b6b4845acf0b9",
  99901: "246fd3106f0f65a32a26fa29744492864d535178f11dcb26c3e38b2489009d25",
  5042: "a81961faefca6fcd16a6ae5342e5c76676a31b5d635aee3fa5481f53190cdbc8",
  5042002: "4e949f96d981c81d98c4696366801bf0b462ff7f8358a6ac1568eb6c5ba2d123",
  84532: "5aa3d2211062f1426b5c36842c5e9556dd15c5ecf212aac6c09b05dbf0652246",
  31337: "16573a931ff597c4fa8c5f0ecb9c3e5404ea37c2534c2191715bd3d276f856e6",
  421614: "dd6657432590c2ec090abcb8d6ecb6b7d8d0457ba013016d7b946bdfa41c0a3e",
  11155111: "fa969cfd46c2e2a2cf877fd9feaf87da5a0cc5bce17f41f95df3df8d63b9a662",
};
const SLOTS = { 8453: 0, 84532: 1, 31337: 2, 1: 3, 42161: 4, 4663: 5, 421614: 6, 11155111: 7, 99901: 8, 57073: 9, 56: 10, 5042: 11, 5042002: 12 };

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };

ok(JSON.stringify(E.CHAIN_SLOTS) === JSON.stringify(SLOTS), "every network keeps its identity key slot; a slot is never moved or reused");
const master = sha256(new TextEncoder().encode("opeq evm wallet test master"));
const id = E.deriveIdentityTree(master);
const account = E.accountAddress(id.pubSeed, id.root);
ok(account === "0xf14af78abbd330940ba054e009a330e458d7caf0", "the test identity still maps to the same account address");
for (const [chain, pin] of Object.entries(PINS)) {
  const got = createHash("sha256").update(E.bootstrapCall(master, Number(chain), account, id).calldata).digest("hex");
  ok(got === pin, `network ${chain}: the bootstrap message is byte for byte the one every release signed`);
}
console.log("A failure here means a change would make an identity key sign a second, different bootstrap. Never update these pins; keep the old signing code instead.");
console.log(fail ? `${fail} FAILED, ${pass} passed` : `ALL ${pass} PASSED`);
process.exit(fail ? 1 : 0);
