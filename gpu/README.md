# OPEQ Quantum GPU search

`qsb_pin.cu` runs the pinning search for an OPEQ Quantum withdrawal on NVIDIA GPUs. It does the same work as the WebGPU search in `web/lib/qsbgpu.wgsl` and must agree with the CPU reference in `web/lib/qsbsolve.js` bit for bit.

The search is keyless. A job file holds only public data: the SHA-256 midstate and tail of the withdrawal's sighash, and the point table for the nonce signature. It never contains words, seeds or HORS preimages, so it can run on rented, untrusted machines. Whoever runs it does learn the withdrawal it solves (see `docs/quantum-security.md`).

## Build

```
nvcc -O3 -arch=native -o qsb_pin gpu/qsb_pin.cu
```

## Check against the reference (on the GPU machine, needs Node.js 20+)

```
node gpu/qsbjob.mjs export .
./qsb_pin job.bin 0 1000 64 1 > dbg.txt
./qsb_pin job.bin 0 0 16777216 2 > easy.txt
node gpu/qsbjob.mjs verify . dbg.txt
node gpu/qsbjob.mjs verify . easy.txt
```

Mode 1 prints the RIPEMD-160 puzzle hash of every recovery key for 64 tries, mode 2 uses an easy target (1 in 16) so hits appear at once, and mode 0 is the real strict-DER search. The second argument is the high 32 bits of the 64-bit search nonce.

## Speed

```
./qsb_pin job.bin 0 0 4294967295 0
```

prints tries and recovery keys per second as it goes.

The round searches (subset selection) are not in this file yet.
