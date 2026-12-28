# OPEQ Quantum GPU search

`qsb_pin.cu` runs the pinning search and `qsb_round.cu` the two round searches (subset selection) for an OPEQ Quantum withdrawal on NVIDIA GPUs. It does the same work as the WebGPU search in `web/lib/qsbgpu.wgsl` and must agree with the CPU reference in `web/lib/qsbsolve.js` bit for bit.

The search is keyless. A job file holds only public data: the SHA-256 midstate and tail of the withdrawal's sighash, and the point table for the nonce signature. It never contains words, seeds or HORS preimages, so it can run on rented, untrusted machines. Whoever runs it does learn the withdrawal it solves (see `docs/quantum-security.md`).

## Build

```
nvcc -O3 -arch=native -o qsb_pin gpu/qsb_pin.cu
nvcc -O3 -arch=native -o qsb_round gpu/qsb_round.cu
```

## Check against the reference (on the GPU machine, needs Node.js 20+)

```
node gpu/qsbjob.mjs export .
./qsb_pin job.bin 0 1000 64 1 > dbg.txt
./qsb_pin job.bin 0 0 16777216 2 > easy.txt
node gpu/qsbjob.mjs verify . dbg.txt
node gpu/qsbjob.mjs verify . easy.txt
node gpu/qsbjob.mjs export-round . 0
./qsb_round round0.bin 1000 64 1 > rdbg.txt
./qsb_round round0.bin 0 4194304 2 > reasy.txt
node gpu/qsbjob.mjs verify-round . rdbg.txt 0
node gpu/qsbjob.mjs verify-round . reasy.txt 0
```

Repeat the round checks with `1` for round 2.

Mode 1 prints the RIPEMD-160 puzzle hash of every recovery key for 64 tries, mode 2 uses an easy target (1 in 16) so hits appear at once, and mode 0 is the real strict-DER search. The second argument is the high 32 bits of the 64-bit search nonce.

## Speed

```
./qsb_pin job.bin 0 0 4294967295 0
```

prints tries and recovery keys per second as it goes.

Each round search ranks the C(150, 9) subsets and rebuilds the sighash from the first deleted dummy onward: about 6.6 KB per try in round 1 and 1.7 KB in round 2.

## Measured speed (RTX 4090, CUDA 13.4, 2026-12-05)

| search | rate | expected time per puzzle |
|---|---|---|
| pinning | 278 M tries/s | 31 h |
| round 1 | 91 M subsets/s | 95 h |
| round 2 | 122 M subsets/s | 71 h |

About 200 GPU-hours per withdrawal on one RTX 4090, all three puzzles verified bit-exact against the JavaScript reference. The kernels use a 24-bit window table (11 GB, built on the GPU in about a second), PTX carry chains for field multiplication, a separate squaring, batched inversion over 8 tries per thread, unrolled SHA-256 and RIPEMD-160, and precomputed fixed SHA blocks for the round tails. Build with `-DQW=16` for cards with less than 12 GB of memory. `qsb_dertest.cu` checks the strict-DER test against the reference.

Since 2026-12-05 each recovered point is hashed in all three encodings Bitcoin accepts (compressed, uncompressed, hybrid), so a sighash gives up to 12 puzzle keys. Candidate numbers in `HIT`/`DBG` lines are `point * 3 + encoding`, matching `pinTries`/`roundTries`. The WebGPU kernel still checks the compressed form only.

With all three encodings (RTX 4090, 2026-12-05, verified 768/768 debug hashes per kernel): pinning 229 M tries/s (13 h per puzzle), round 1 74 M subsets/s (39 h), round 2 99 M subsets/s (29 h), about 81 GPU-hours per withdrawal.

## Setting up a vault (`vault.mjs`)

Not yet tested on mainnet and not externally audited. Use regtest or signet until it is.

1. `node gpu/vault.mjs new <dir> --network main|signet|regtest` prints 24 new words. A v4 session puts each vault secret in a cell of its own (as the wallet does from 1.24), which makes solving about 7 times faster; `--uniform` makes the older kind, and sessions written before 1.24 keep the kind they were made with. They open the withdrawals; whoever has them can solve their own spend of the vault, so treat them like a private key. `master.key` in the session directory holds the same secret: delete the directory once the vault is funded and the kit is backed up. Each tranche directory gets only its own vault seed, never the words.
2. `node gpu/vault.mjs plan <dir> --amount <sats> --tranches <n> --withdraw-fee-rate <sat/vB> --fund-fee-rate <sat/vB> --hot <addr,...> --change <addr> --utxo <txid:vout:sats:addr>` builds the funding transaction from your own P2WPKH or Taproot coins and writes an unsigned `funding.psbt`. Its txid is printed and cannot change after signing.
3. Sign and finalize the PSBT in your own wallet, save the signed PSBT to a file, and do not broadcast it. Do not bump its fee either: a new txid makes every solved withdrawal useless. `node gpu/vault.mjs signed <dir> <file>` checks that the signed transaction is exactly the planned one, signed with SIGHASH_ALL, and that the coins really hold the amounts you typed (otherwise the difference would go to the miner).
4. Solve every tranche: `node gpu/solve.mjs init <dir>/tranche-<k> <dir>/tranche-<k>/setup.json`, then `connect` and `tick` as above. Each tranche directory gets its own `withdrawal.hex`. A lock file stops a second session for the same vault.
5. `node gpu/vault.mjs seal <dir>` checks every withdrawal against the full consensus rules and the funding transaction, and writes `withdrawals.kit.json`, encrypted under the words. A vault is sealed once.
6. `node gpu/vault.mjs fund <dir> --submit` asks for the words again, checks the coin amounts against the blockchain, and sends the funding transaction to MARA Slipstream. It refuses until the kit is sealed, holds exactly the checked withdrawals, and the words match.
7. Later, from any machine: `node gpu/vault.mjs withdraw withdrawals.kit.json <tranche> --submit` asks for the words (not shown on screen) and sends that withdrawal to Slipstream.

`--test-level` vaults (regtest and signet only) are solved on the CPU in minutes with `solve-test`, to rehearse the whole flow. Their withdrawals cannot be mined, and `fund` stops before broadcasting.
