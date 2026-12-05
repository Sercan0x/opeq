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
