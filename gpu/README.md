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

With all three encodings (RTX 4090, 2026-12-05, verified 768/768 debug hashes per kernel): pinning 229 M tries/s (21 h per puzzle), round 1 74 M subsets/s (40 h), round 2 99 M subsets/s (30 h), about 91 GPU-hours per withdrawal.
