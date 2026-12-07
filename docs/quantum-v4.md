# OPEQ Quantum v4: pre-solved, relayable withdrawals (draft, 2026-12-07)

## What is new

Quantum-resistant spends without a soft fork (StarkWare QSB, Fireblocks PQB, Espresso PQSB) are ground at spend time. Their security level is capped by how long a spender is willing to wait. Espresso's relayable SegWit variant stops at 88 bits for that reason.

OPEQ grinds every withdrawal once, at setup, before the coins are deposited. The funding transaction spends only SegWit or Taproot inputs, so its txid is fixed before it is signed, and each vault outpoint is known in advance. The withdrawals (fixed amounts and destinations) are solved against those outpoints, checked against the consensus and relay rules, sealed under the owner's words, and broadcast later with no computation.

With no time limit at spend time, the level is a setup cost. We are not aware of an earlier publication of this idea; Fireblocks' whitepaper states that no precomputation is possible before the UTXO exists. OPEQ first published the pre-solved design on 2026-12-06 (opeq.io/blog-quantum-bitcoin).

## Construction

v4 follows Espresso Systems' PQSB SegWit design with pins (https://github.com/EspressoSystems/PQSB). The code is ours (web/lib/qv4.js), written from their documentation without using their code. At their level-88 parameters it reproduces the skeleton of their mainnet witness script byte for byte, and our interpreter validates their mainnet spend fa160ab0.

- P2WSH output; the witness script (1,985 bytes, 201 ops) holds a pool of 79 HASH160 commitments of openings DER(r, s_j) with r = x(G/2).
- 9 positions, chained by OP_CODESEPARATOR: position l uses the BIP143 digests of contexts l and l+1. Each opens one committed scalar and gives T = (r, t) of exact length D_l plus keys A and B; four ECDSA checks force the scalar near the position's challenge.
- 4 pinned positions also open the commitment below their selection by a tag, which limits an observer to (9-4)! = 120 arrangements of the revealed openings.
- A co-signature with a fresh key, hidden behind the P2WSH hash until the spend.
- The nonce is nLockTime (2^29 values per nSequence, nSequence with bit 31 set).

## Levels and cost

| Level | D | Expected tries (to the first valid withdrawal) | One RTX 5090 |
|---|---|---|---|
| 80 | 56, 8x59 | 2^34.6 | seconds |
| 88 | 55, 8x59 | 2^42.6 | about 30 minutes (18 in our run) |
| 96 | 55, 58, 7x59 | 2^50.6 | about 5 days; 16 GPUs, about 8 hours |

Espresso publishes 2^31.8 / 2^39.8 / 2^47.8 for these levels. Those figures count expected solutions per nonce; the expected number of nonces until the first success is about 7 times higher (measured: per-position hit rates match theory, and about 51% of candidate nonces pass the pin assignment).

Our CUDA search runs at 3.97 x 10^9 nonces per second on an RTX 5090. The CPU search runs at about 30 x 10^6 per second on a 16-thread laptop.

## Review (2026-12-07)

- Solver: C, CUDA and JavaScript agree on every nonce tested; GPU digests match the host reference 16/16; hit rates match theory.
- Relay: funding and withdrawals pass Bitcoin Core's default policy (separate node, standard transactions only). The withdrawal fee is planned for 1,100 vB (measured 1,060 to 1,075). A withdrawal whose fixed fee falls below the relay minimum is rescued by CPFP from the hot output (tested with submitpackage).
- Script: an automated review of the pins construction could not be completed. Our own fuzzing of the witness (indices pointing anywhere, swaps, deletions, insertions, bit flips) accepted none of about 6,000 mutations. Fuzzing is not a proof. Espresso's own documentation states the pins lock is unreviewed; an external review is required before real funds.

## Rules

1. One solved withdrawal per vault, ever. Raise a stuck fee by CPFP, never by solving again.
2. Keep solved withdrawals encrypted until broadcast. Before broadcast the P2WSH hides the script entirely; a leaked withdrawal hands its openings to an attacker with unlimited time (88 bits is weak against that, 96 moderate).
3. Prefer level 96 for long-term storage.
