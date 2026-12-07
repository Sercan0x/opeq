# OPEQ Quantum v4: regtest proof (88 bits, relayed normally)

A pre-solved, quantum-resistant Bitcoin withdrawal at 88.09 bits, ground on one rented RTX 5090, then accepted by Bitcoin Core's standard mempool and mined on regtest. No miner-direct submission was needed.

| | |
|---|---|
| Vault | P2WSH output 1 of funding `39520ca3ee914f5297ad17423faecfef89bc6c407bfae15d404dd648fa9817cf`, 100,000 sats |
| Witness script | 1,985 bytes, 201 ops (`witness-script.hex`) |
| Withdrawal | `df8509596233ad54b5a1224affca173fd5c988cf4eb0fbcf76897f0d2c3a7e3d`, 1,060 vB, 51 witness items |
| Block | 120, `7d4c1a7c400e1e8f71152d7eb30612ca2fd3d732d4289971c40e25d9128bca9b` |
| Level | 88.09 bits per forgery try |
| Search | nonce 3,999,351,476,293 (nLockTime 700,052,805, nSequence 0x80001d19), about 4.2 x 10^12 tries in 18 minutes at 3.97 x 10^9 per second |

Regtest is a private chain, so this txid is not on any public explorer. The proof is the chain itself.

## Check it with Bitcoin Core

Feed `blocks.txt` (120 raw blocks, height 1 first) into an empty regtest node. Core validates every block, including the withdrawal in block 120.

```
bitcoind -regtest -datadir=/tmp/opeqv4 -daemon
while read -r b; do bitcoin-cli -regtest -datadir=/tmp/opeqv4 submitblock "$b"; done < blocks.txt
bitcoin-cli -regtest -datadir=/tmp/opeqv4 getrawtransaction df8509596233ad54b5a1224affca173fd5c988cf4eb0fbcf76897f0d2c3a7e3d true 7d4c1a7c400e1e8f71152d7eb30612ca2fd3d732d4289971c40e25d9128bca9b
```

## Check it with the OPEQ interpreter

```
node gpu/verifyproof.mjs proof/quantum-v4-regtest
```

This runs the witness against the funding output with the consensus flags plus the relay flags Bitcoin Core applies (NULLFAIL, LOW_S, MINIMALDATA, CLEANSTACK, compressed keys).

The construction is Espresso Systems' PQSB SegWit design with pins; the code, the pre-solved setup and the GPU search are OPEQ's. See [docs/quantum-v4.md](../../docs/quantum-v4.md).
