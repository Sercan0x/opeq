# OPEQ Quantum: regtest proof

A full-difficulty OPEQ Quantum withdrawal, solved on GPUs before the vault was funded, then mined by Bitcoin Core 32.1 on regtest.

| | |
|---|---|
| Funding tx | `921142cd99408311903cb64b8e6a4f84bb3736fa652af473c79a7eb1436ba4d0` (output 0: 9,781-byte bare QSB script, 0.5 BTC) |
| Withdrawal tx | `f44314191e6ff47ccf0499c7d9b0af08291c86a29e725f32eed9d234740f183f` (1,335 bytes) |
| Block | 105, `4d9172b781f3eb3d5ef187b335dd3eb09a70ce45c64ca8916b384c668339dee1` |
| Paid out | 0.499972 BTC |
| Pinning nonce | 24,879,394,063,193 |
| Round 1 subset rank | 58,433,451,818,056 |
| Round 2 subset rank | 5,100,293,081,932 |

The withdrawal was assembled and checked against the consensus rules before the funding transaction was broadcast. Its scriptSig carries no ECDSA signature made with a private key: every signature in it is a hash puzzle solution.

## Files

- `blocks.txt`: all 105 regtest blocks, raw hex, one per line, height 1 first
- `funding.hex`: the signed funding transaction
- `withdrawal.hex`: the withdrawal

## Check it with Bitcoin Core

Start an empty regtest node and feed it the blocks. Bitcoin Core validates every block, including the withdrawal in block 105, with its own consensus code.

```
bitcoind -regtest -datadir=/tmp/opeqproof -daemon
while read -r b; do bitcoin-cli -regtest -datadir=/tmp/opeqproof submitblock "$b"; done < blocks.txt
bitcoin-cli -regtest -datadir=/tmp/opeqproof getblockcount
bitcoin-cli -regtest -datadir=/tmp/opeqproof getrawtransaction f44314191e6ff47ccf0499c7d9b0af08291c86a29e725f32eed9d234740f183f 1 4d9172b781f3eb3d5ef187b335dd3eb09a70ce45c64ca8916b384c668339dee1
```

`submitblock` prints nothing for an accepted block. The count ends at 105.

The spend is valid by consensus but not standard: Bitcoin Core's mempool refuses it with `non-mandatory-script-verify-flag (Signature is found in scriptCode)`. That is why it was mined with `generateblock` here, and why a mainnet withdrawal goes to a miner directly.

## Check it with the OPEQ interpreter

```
node gpu/verifyproof.mjs
```

This runs the withdrawal against the vault script in the funding output with the repository's legacy script interpreter (consensus flags, real ECDSA).

Built on StarkWare's QSB construction. Security analysis: [docs/quantum-security.md](../../docs/quantum-security.md).
