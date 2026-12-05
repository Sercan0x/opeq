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
2. **Round 1.** The attacker must select exactly the 8 signed dummies whose preimages were revealed (each signed selection needs a preimage, and he knows exactly 8), plus one free bonus pick from the rest of the pool. Bonus picks that point at already chosen items add about 11 more options. 153 options.
3. **Round 2.** The 7 revealed signed dummies plus two free bonus picks: C(143,2) plus degenerate picks, about 11,869 options.

## Numbers

DER validity of a random 20-byte value: 2^-46.42. A DER hit is usable for key recovery with probability 3/4 (x = r or x = r + n). The search space per round is C(150,9) = 2^46.24.

| keys per sighash | per-sighash hit | honest work | expected solutions per round | attacker work | under Grover |
|---|---|---|---|---|---|
| 2 (one x, both parities) | 2^-45.83 | 2^47.4 | 1.33 | 2^116.7 | ~2^58.3 |
| 4 (x = r and r + n) | 2^-44.83 | 2^46.4 | 2.65 | 2^113.7 | ~2^56.8 |

The attacker work is the expected number of candidate transactions `T'` to try, about one sighash and four key recoveries each. QSB's paper gives 2^118 for its Config A. The difference comes from counting all recovery keys, which helps the honest spender and the attacker alike.

We use four keys per sighash: it halves the honest cost and makes each round solvable with high probability (2.65 expected solutions instead of 1.33). It costs 3 bits of security.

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

## Not covered by this note

- An independent review of the script and the counting above.
- Implementation bugs in the solver and the witness builder beyond our tests.
- Miner behaviour: the transactions are non-standard and depend on miner-direct submission (MARA Slipstream).
- Soft-fork risk: FindAndDelete removal (proposed in 2019, not in BIP-54), and BIP-361 phase B, which does not define hash-secured legacy scripts.
