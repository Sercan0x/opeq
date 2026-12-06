# OPEQ Quantum: security analysis (draft, 2026-12-05)

OPEQ Quantum locks Bitcoin in a hash-based script built on StarkWare's QSB idea (Avihu Levy, April 2026), and adds a vault design: every withdrawal is solved once at setup, as a ladder of tranches. This note covers the script we actually built (`web/lib/qsb.js`), the changes we made to QSB, and what the pre-solved design changes in the threat model. It is a draft for review, not an audit.

## Threat model

- The attacker has a quantum computer that runs Shor: from any public key it gets the private key, and it can make an ECDSA signature for any key. ECDSA therefore protects nothing; the script uses signatures only as vehicles.
- Hashes (SHA-256, RIPEMD-160, HASH160) stay hard. Grover can give at most a square-root speedup on hash searches.
- The useful attack is replacement: the attacker learns a valid withdrawal `T` before it is mined and builds a different transaction `T'` that spends the same vault.

## What a withdrawal reveals

Each spend reveals the two pinning keys, and for each round the selection indices, the HORS preimages of the signed selections (8 in round 1, 7 in round 2), the dummy keys, the nonce key and the puzzle key.

## What `T'` needs

All three puzzles must hold again for `T'`, because every nonce signature is SIGHASH_ALL:

1. **Pinning.** Some recovery key of the pinning nonce signature for `T'` must RIPEMD-160 to a strict-DER signature whose `r` (or `r + n`) is a curve x-coordinate.
2. **Round 1.** The attacker must select exactly the 8 signed dummies whose preimages were revealed (each signed selection needs a preimage, and he knows exactly 8), plus one free bonus pick from the rest of the pool: 142 options. Bonus picks that point at already chosen items, the nonce or the multisig dummy all fail (tested), so they add nothing.
3. **Round 2.** The 7 revealed signed dummies plus two free bonus picks: C(143,2) = 10,153 options.

## Numbers

DER validity of a random 20-byte value: 2^-46.42. A DER hit is usable for key recovery with probability 3/4 (x = r or x = r + n). The search space per round is C(150,9) = 2^46.24.

Each recovered nonce point can be pushed in three encodings that consensus accepts: compressed (02/03), uncompressed (04) and hybrid (06/07, rejected only by the STRICTENC policy). Each encoding hashes to a different puzzle value, so an attacker gets 3 tries per recovered point.

| puzzle keys per sighash | per-sighash hit | honest work | expected solutions per round | attacker work | under Grover |
|---|---|---|---|---|---|
| 4 (x = r and r + n, compressed only) | 2^-44.83 | 2^46.4 | 2.65 | 2^114.0 | ~2^57 |
| 12 (all three encodings) | 2^-43.25 | 2^44.8 | 7.9 | 2^109.3 | ~2^54.6 |

The attacker work is the expected number of candidate transactions `T'` to try and must be read from the 12-key row, because the attacker may use every encoding. Our solver today uses the 4 compressed keys; using all encodings would make the honest search about 3 times cheaper at no further security cost, since the attacker already has them. QSB's paper gives 2^118 for its Config A; the difference is that we count all recovery keys and encodings.

## Our changes to QSB

- **Dummy signatures use SIGHASH_ALL, not the SIGHASH_SINGLE bug.** Dummy keys are recovered per transaction from the final sighash. The dummies were never a security constraint, so this changes nothing in the analysis above. It removes the dependency on the SIGHASH_SINGLE bug and frees the transaction layout (no input-index trick). It still depends on FindAndDelete in legacy script.
- **Round 1 ends in CHECKMULTISIGVERIFY.** A failed round 1 cannot be left buried on the stack.
- **Selection bound.** Every selection is clamped with OP_MIN to the bottom of the dummy pool (n + 1 in our layout). A signed selection whose index points above the pool lands its commitment slot on a 9-byte dummy and fails EQUALVERIFY. An index past the pool is clamped, so it can never reach witness items the attacker controls. Tests: `web/test/t_qsb.mjs`.
- **Search nonce in a trailing OP_RETURN.** Only the tail of the sighash changes per try. It is committed by SIGHASH_ALL like any output.

## New in the pre-solved design: the attack window

In plain QSB the replacement attacker has only the time between seeing `T` and its confirmation, minutes to hours. Our withdrawals are solved at setup and can sit for years. Anyone who learns a solved withdrawal before it is broadcast (the transaction, the subset picks, the nonce), without the preimages, can search for `T'` offline for as long as he likes. When the real withdrawal is broadcast he only copies the revealed preimages into his precomputed `T'`.

- Classically this is still 2^113.7 work: infeasible with or without time.
- Under Grover it is about 2^57 quantum iterations, each a deep circuit (SHA-256 tail, an elliptic-curve multiplication, RIPEMD-160). Far beyond early quantum computers, but a long time window makes it less far than a mempool window does.

Who can learn the solved data:

1. **Whoever runs the search.** The search is keyless, so untrusted GPUs cannot steal coins, but they do learn `T` and the picks.
2. **Anyone who reads the stored withdrawals** (device storage, recovery kit).

Mitigations:

- Store solved withdrawals encrypted with a key derived from the words, so a leaked kit file alone reveals nothing.
- Offer self-solving (slow, private) and say clearly that an outsourced solver learns the withdrawals it solved.
- Keep each tranche small enough that a future Grover attack on one tranche is not worth its cost, and migrate the ladder to a post-quantum output type (BIP-360 or successor) as soon as Bitcoin has one.

## One-time rule: never solve a vault twice

Each withdrawal reveals the preimages of its signed selections. If two different withdrawals of the same vault ever become public (a re-solve to raise a stuck fee, or two leaked kits), the attacker knows 16 round-1 and 14 round-2 preimages, and his work falls to about 2^84. The code therefore solves each vault once, from the funding transaction itself, and a stuck withdrawal is bumped only by spending its hot output (CPFP, sent to the miner as a package), never by solving the vault again.

## Third-party malleability

Nothing in the scriptSig is signed. Anyone can re-encode keys, pad numbers or add pushes without breaking validity, which changes the withdrawal's txid and can lower its fee rate by inflating it. Coins cannot be redirected (outputs are committed), but wallets must track a withdrawal by the vault outpoint it spends, not by txid.

## Funding and relay

The vault outputs are bare 9.8 KB scripts, so the funding transaction is non-standard too and must also go to the miner directly. Tranches are capped at 10 per funding transaction (about 98 KB). The funding transaction may spend only SegWit or Taproot inputs, so its txid is fixed before signing and the withdrawals can be solved before it is broadcast; the code checks every vault output against the plan.

Standard nodes reject QSB spends even with `-acceptnonstdtxn`, through the `CONST_SCRIPTCODE` policy ("Signature is found in scriptCode"), because FindAndDelete has to remove signatures. This is policy, not consensus.

## Tested against Bitcoin Core

On a local regtest chain with Bitcoin Core 32.1: the funding transaction was built unsigned, its txid computed, then signed by Core's wallet; Core reported the same txid, accepted the 9,781-byte vault output and mined it. A withdrawal whose puzzles were solved only at test difficulty, mined directly with `generateblock`, was rejected by Core's consensus check at the puzzle signature ("Non-canonical DER signature"), the same place and reason our interpreter gives. On 2026-12-06 a withdrawal solved at full difficulty (pinning plus both rounds, about 280 RTX 4090 hours in total because of bad luck against an expected ~80) passed our full consensus check with real ECDSA verification and was mined by Bitcoin Core 32.1 with `generateblock` (withdrawal txid f44314191e6ff47ccf0499c7d9b0af08291c86a29e725f32eed9d234740f183f, 1,335 bytes, after the funding transaction confirmed). Core's mempool still refuses it through `CONST_SCRIPTCODE`, as expected.

## Not covered by this note

- An independent review of the script and the counting above.
- Implementation bugs in the solver and the witness builder beyond our tests and the first attack round (2026-12-05).
- Miner behaviour: the transactions are non-standard and depend on miner-direct submission (MARA Slipstream).
- Soft-fork risk: FindAndDelete removal (proposed in 2019, not in BIP-54), and BIP-361 phase B, which does not define hash-secured legacy scripts.
