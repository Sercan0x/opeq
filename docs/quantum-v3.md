# OPEQ Quantum v3: design notes and attack round (draft, 2026-12-07)

v3 replaces the v1 QSB vault. It follows the PQSB-Legacy construction published by Espresso Systems ("Practical Quantum Safe Bitcoin", https://github.com/EspressoSystems/PQSB). The construction is theirs; the code here is ours (web/lib/qv3.js, gpu/qv3solve.c), written from their paper and docs without using their code. Earlier work it builds on: StarkWare's QSB, Robin Linus' Binohash, Fireblocks' PQB.

## Construction

- Fixed nonce point R = G/2, so r is 21 bytes.
- Four components. Each takes two legacy sighashes of the same transaction under different OP_CODESEPARATOR contexts and forms d = 2(z0 - z1) mod n.
- The spender opens one committed scalar s (commitment SHA1(DER(r,s)||01)) and gives T = (r, t) with t = |d ± s| of exactly D bytes, plus keys A and B. Four ECDSA checks force s to be close to ±d. No curve operation is needed per try.
- Component 0 is ground with a nonce in nLockTime and nSequence. Components 1 to 3 are ground by choosing which t dummy signatures CHECKMULTISIG deletes from a shared table (FindAndDelete). Table entries are opened at three hash rungs, so an opening revealed in one component cannot be used at an earlier one.
- A co-signature with SIGHASH_ALL covers the whole transaction classically. Its key is public from funding, so it adds nothing against a quantum attacker.

## Levels

| Level | D | t | K | N | Script | Ops (incl. multisig keys) |
|---|---|---|---|---|---|---|
| 124 | 56,56,56,56 | 4,4,4 | 206 | 30,37,40,43 | 9,982 B | 201 |
| 132 | 55,56,56,56 | 4,4,4 | 222 | 48,26,26,26 | 9,974 B | 201 |
| 140 | 56,56,55,55 | 3,4,5 | 230 | 28,29,30,28 | 9,990 B | 200 |

The level is the forger's work per try against one observed spend: the product of p_D = 2^(8(D-28)+1)/n over the four components. Grover halves it.

Pre-solved withdrawals have no time limit at setup, so OPEQ uses 140 bits (132 at least). Espresso's lower levels rely on a short in-flight window; a stored withdrawal does not have one until it is broadcast.

Measured on a laptop CPU (i5-13500H, 16 threads, native solver with SHA-NI): a 124-bit spend in 2.5 to 6 minutes. A 124-bit spend was mined by Bitcoin Core 32.1 on regtest (block 109, spend 4d1036cd2e69d2623ceeca27e6bc13e85040fa2b4b392a02c066d245837d7ad8).

## Rules

1. Never publish two different solved spends of the same vault output. With two, the forger gains subset freedom and the level drops by about 30 bits. Raise a stuck fee only by CPFP on the hot output.
2. Keep solved withdrawals encrypted until they are broadcast. A leaked withdrawal hands over its openings early.
3. Every vault gets its own seed. qv3 mixes the parameters into the seed, and the vault index comes from the master.
4. Real vaults need explicit parameters of at least 124 bits; test parameters must be marked as tests.

## Attack round (2026-12-07)

Three independent reviews: forging a spend, solver correctness, security accounting.

- Security accounting: the predicate matches the paper (both signs are already counted in p_D). Revealed scalars cannot be reused across components (unique commitments). The rung chain forces the forger to one subset assignment. Levels 124/132/140 hold for our exact predicate.
- Solver: no bug. About 4,000 hits matched the JavaScript reference exactly. Every subset is enumerated once. The low success rate seen in one run was chance (60 full sweeps at the real parameters gave 82% against an expected 71%).
- Forgery review: the automated reviewer stopped early. Our own argument for the unclamped table selections: a selection index that points outside the table either copies an item whose hash would need a preimage, or consumes a witness item. Consuming one shifts later fixed-depth fetches, so the topmost remaining witness role receives a list commitment, which is not a valid key, signature or number (commitments that parse as DER are rejected at build time). Only an opening role can absorb it, and that starts a hash chain that ends only at a preimage. This is an argument, not a proof, the same status as in Espresso's paper. An external review should look here first.

Fixed after the round:
- `build()` requires explicit parameters and refuses fewer than 124 bits unless marked as a test.
- Seeds are mixed with the parameters.
- Committed scalars must sit further apart than the predicate window (the native solver relies on it).
- The native solver refuses thread counts outside 1 to 64.

Open:
- Wire v3 into the vault tool (pre-solved setup, kit, PSBT funding). The withdrawal size is about 1.75 kB, so the v1 fee constant must change.
- A browser solver (WASM) for the wallet.
- An external review.
