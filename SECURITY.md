# Security

opeq is a mainnet beta. Start with small amounts. There has been no external audit yet.

## Reporting a vulnerability

Email **hello@opeq.io** with the details and, if possible, steps to reproduce, or report it privately on GitHub: open the [Security tab](https://github.com/Sercan0x/opeq/security) and choose *Report a vulnerability*. Please do not open a public issue for security problems. You will get a reply within 72 hours.

Useful areas to look at:

- the on-chain program (`program.py`, `asm.py`, reference model `refmodel.py`)
- one-time key handling in the clients (`opeq.py`, `web/lib/engine.js`): any way to make a client sign the same leaf twice for different messages is critical
- the browser extension (`extension/`)
- DOKO (`doko/worker.js`, `web/lib/bot.js`): OAuth and sessions, isolation between accounts, and anything that makes paper results wrong

## Scope notes

- The mainnet program's upgrade authority is a single opeq wallet held by the developer, with no timelock. This is a known trust assumption.
- Swaps rely on Jupiter's public API for routes. The wallet does not trust it: every instruction is checked, the signed transaction is simulated before it is sent, and a self-transfer after the swap makes the token program itself undo the whole transaction if less than the approved minimum arrives. A swap whose simulation delivers clearly more than Jupiter quoted is refused, because a lowered quote would widen the slippage.
- Bridges rely on Relay's API. The wallet checks the order Relay describes (receiver, amounts, refunds, fees, deadline) and builds the deposit itself, but the deposit names Relay's order id, and the wallet cannot yet recompute that id from the order. A dishonest Relay API could pair a correct-looking order with the id of a different one, so a bridge trusts api.relay.link, not only Relay's delivery.
- Solana: if two devices both try *Use on this device* at the same time and both attempts fail to land, they can pick the same one-time key (about 1 in 256). Retry on the device you started on.
- EVM: *Use on this device* signs a message fixed by the half hour it runs in (key, deadline and new tree all follow from the 24 words and that half hour), so every device that tries in the same half hour signs exactly the same thing. Tries in different half hours use different keys for 28 hours; after that the same key comes round, and a copy that already used it refuses. Two devices that each tried exactly 28 hours apart on a tree that never moved can still collide.
- A sent transaction that expires without landing is burned: the wallet spends a later key so the chain's counter moves past it. Until that burn lands, restoring an older copy of the wallet file could sign the expired key again. The USB edition keeps the newest copy when a save was cut off, and the SDK refuses a record older than the counter it saved last.
- Hashes are 16 bytes (n = 128 bits), about 2^64 work against a quantum search, the same level as SPHINCS+-128 and NIST level 1.
- Quantum vaults made before 1.24 were solved without the arrangement cutoff: about 5% of their withdrawals leave a forger 240 orders of the openings instead of 120 (0.1% leave 360), one bit (1.6 bits) below the stated level once the withdrawal is seen. Vaults made from 1.24 filter these out, as Espresso's signer does.
- Never let two different solved withdrawals of one quantum vault become public. Together they show 18 openings and 8 tags, and the level collapses. Raise a stuck withdrawal's fee by CPFP from the hot output, never by solving again, and do not recover the same vault on a second device while its first withdrawal may still be in the mempool. `Q4.leftOfTx(vault, tx)` tells how many orders a sealed withdrawal leaves a forger.
- Bitcoin is protected by keeping public keys hidden, not by post-quantum signatures, which Bitcoin cannot verify yet. A private spend trusts the MARA pool, and a public spend shows the key in the mempool until it is mined. Coins someone sends to an already used address are exposed until the wallet moves them.
- The quantum tripwire relies on the coin servers telling the truth about the watched coins. A lying server can raise a false alarm, which only switches the wallet to private sending until both servers agree it was false, or hide a real one; both servers are asked and either one reporting a move counts.
- Ownership seals are evidence for a rescue rule Bitcoin may never adopt; they do not protect coins. The OpenTimestamps calendars learn a commitment and the time it was made, nothing about the address. A calendar that is down or lies can delay a seal or leave it unanchored, never mark it anchored, because the wallet checks the proof against the block itself on both coin servers. The recovery kit leaves signatures out unless the quantum alarm is on; with them it shows public keys and must be kept private.
- DOKO uses paper money only. It holds no keys and cannot move funds; its risks are account takeover, data between accounts and availability.
- Never share your 24 recovery words. opeq will never ask for them.
