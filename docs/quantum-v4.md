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

| Level | D | Expected tries, cell vaults (from 1.24) | Expected tries, earlier vaults | One RTX 5090, cell vaults |
|---|---|---|---|---|
| 80 | 56, 8x59 | 2^31.8 | 2^34.6 | about a second |
| 88 | 55, 8x59 | 2^39.8 | 2^42.6 | about 4 minutes |
| 96 | 55, 58, 7x59 | 2^47.8 | 2^50.6 | about 17 hours; 16 GPUs, about an hour |

The cell figures are Espresso's (1 / (ways x kept), with kept = 0.952), and they hold because each secret scalar sits in a cell of its own, so the 2N acceptance windows around +-s_j never overlap and a position has at most one hit per nonce. Measured at nine 59-byte positions: 0.0125 of nonces hit every position (0.615^9) and 0.0041 give a spend, against Espresso's 0.0045.

Vaults made before 1.24 draw their scalars uniformly. Their windows can overlap, a position can have several hits, and the expected number of solutions per nonce then overstates the chance of at least one: such a vault needs about 7 times more nonces for the same level. The script and the level are the same; only setup is slower. Earlier vaults keep their scalars and addresses, so they still restore from the words.

### Arrangement cutoff

Since 1.24 the solver keeps a spend only when it leaves a forger at most (9-4)! = 120 orders of its openings, as Espresso's signer does (`arrangements` in web/lib/qv4.js is a port of theirs and agrees with it on every case tested, including random and edge cases). Without the cutoff about 5% of solutions left 240 orders and about 0.1% left 360, one or 1.6 bits below the level against an attacker who sees the spend. Withdrawals solved before 1.24 were not filtered this way; `Q4.leftOfTx(vault, tx)` reads the orders a sealed withdrawal leaves straight from the transaction.

Our CUDA search runs at 3.97 x 10^9 nonces per second on an RTX 5090. The CPU search runs at about 30 x 10^6 per second on a 16-thread laptop.

## Testing

- C, CUDA and JavaScript agree on every nonce tested; GPU digests match the host reference 16/16; per-position hit rates match theory.
- The pin rule and the arrangement count agree with Espresso's own picks() and arrangements() on 6,000 random spends (0 mismatches); 5.1% of pinned spends exceed the cutoff, matching their kept = 0.952.
- Funding and withdrawals pass Bitcoin Core's default policy (separate node, standard transactions only). The withdrawal fee is planned for 1,100 vB (measured 1,060 to 1,075). A withdrawal whose fixed fee falls below the relay minimum is rescued by CPFP from the hot output (tested with submitpackage).
- Fuzzing the witness (indices pointing anywhere, swaps, deletions, insertions, bit flips) accepted none of about 6,000 mutations. Fuzzing is not a proof. Espresso's documentation states the pins lock is unreviewed; an external review is required before real funds.

## Rules

1. One solved withdrawal per vault, ever. Raise a stuck fee by CPFP, never by solving again.
2. Keep solved withdrawals encrypted until broadcast. Before broadcast the P2WSH hides the script entirely; a leaked withdrawal hands its openings to an attacker with unlimited time (88 bits is weak against that, 96 moderate).
3. Prefer level 96 for long-term storage.
