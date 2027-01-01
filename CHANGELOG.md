# Changelog

Versions of the OPEQ wallet (Chrome extension and USB edition). The SDK, `@opeqlabs/sdk`, has its own numbers, given where they changed together. Dates are release dates.

## 1.25.2 (2027-01-01)
- Bridge paused. The Bridge tab is removed on Solana and EVM while Relay, the bridge provider, deals with a reported security incident. It comes back in a later release once Relay is confirmed safe. The wallet approved only the exact amount inside the same transaction as each deposit, so it leaves no open token approval to Relay.

## 1.25.1 (2026-12-31)
Security fixes from a full attack round of the code on 2026-12-30 (six reviewers, no critical or high findings):
- EVM: the takeover key and its deadline use the time both network sources agree on, checked against the computer's clock, so a lying RPC cannot make two devices sign one key.
- Bitcoin: the quantum alarm clears only when both coin servers answer and neither reports a watched coin moved.
- Bitcoin: while the quantum alarm is on, a vault lock goes privately to MARA Slipstream instead of the public mempool.

## 1.25.0 (2026-12-29)
- **Earn** on Solana: lend USDC or SOL through Jupiter Lend. The wallet builds the instructions itself from the lending program's seeds, checks them against the market on chain, bounds the shares received and burned, and test-runs every transaction before asking. The share token stays in the wallet behind the quantum-resistant signature.
- A frozen lookup table (`BisKNvLBq25quz2ZA8qTpDHG5h56NoMuS9YYeZAEKr82`) with the 21 derived Jupiter Lend accounts, checked entry by entry.
- Withdraw all closes the emptied share account and returns its deposit. The portfolio counts Earn at the USDC and SOL it stands for.

## 1.24.0 (2026-12-26), SDK 0.5.0
- Bitcoin quantum vaults put each secret in a cell of its own, as in Espresso Systems' PQSB design: about 7 times fewer tries to set up.
- Every new withdrawal leaves a forger at most 120 orders of its openings, the cutoff Espresso's signer enforces. Older vaults keep their addresses.

## 1.23.0 (2026-12-21)
- Portfolio card on the home screen: the dollar value across Solana, the EVM networks and Bitcoin, split by network, with a 7 and 30 day chart.

## 1.22.0 (2026-12-19), SDK 0.4.4
- Arc, the eighth EVM network, with gas paid in USDC.

## 1.21.0 and 1.21.1 (2026-12-18)
- NFTs on Solana and six EVM networks: view and send with the hash-based signature, spam hidden behind a button. 1.21.1 shows them on the home screen.

## 1.20.0 (2026-12-16)
- Robinhood stock tokens in the Robinhood Chain swap, each address pinned, with issuer and Chainlink price checks.

## 1.19.0 and 1.19.1 (2026-12-15)
- Tokenized shares, ETFs and gold (Backed xStocks) in the Solana swap, each mint checked against the issuer's keys. 1.19.1 knows Backed's rotated keys.

## 1.18.0 to 1.18.4 (2026-12-12)
- Token Check and dollar values on Solana from CoinGecko: mint and freeze powers, pools, holders and a market price check before every swap; a swap 25% or more below market is stopped.

## 1.17.0 (2026-12-12)
- Uniswap swaps on BNB Chain and Elysium.

## 1.16.0 and 1.16.1 (2026-12-12), SDK 0.4.3
- BNB Chain. Network logos in the menu.

## 1.15.0 to 1.15.2 (2026-12-11 and 12), SDK 0.4.1 and 0.4.2
- Ink. Bitcoin vault fixes from two attack rounds.

## 1.14.0 (2026-12-10)
- Quantum-resistant SOL staking: stake, unstake and withdraw from the OPEQ account.

## 1.13.0 (2026-12-09)
- Quantum vault backups, parts opened on explorer.opeq.io.

## 1.12.0 and 1.12.1 (2026-12-07 and 08)
- Bitcoin quantum vault, solved on the user's own graphics card; Find my vaults recovers a vault from the words.

## 1.11.0 and 1.11.1 (2026-12-04)
- Ownership seals for Bitcoin, and hardening from the SDK attack rounds.

## 1.10.0 (2026-12-03)
- Bitcoin on mainnet, with public keys kept off the chain and private sending.

## 1.9.0 to 1.9.2 (2026-11-26 to 12-03), SDK 0.2.0 and 0.2.1
- AI agents on the EVM networks under a spending limit. Attack round fixes.

## 1.8.0 (2026-11-20)
- AI agents on Solana paying x402 services from a capped, revocable allowance. Plain-words preview of token approvals.

## 1.7.0 (2026-11-15)
- Lock for existing Safe and Squads multisigs: an OPEQ approval becomes required.

## 1.6.0 (2026-11-10)
- New wallet design.

## 1.5.0 (2026-11-09)
- Elysium.

## 1.4.0 and 1.4.1 (2026-11-07)
- Uniswap swaps on the EVM networks.

## 1.3.0 (2026-11-05)
- Bridge between Solana and the EVM networks through Relay.

## 1.2.0 (2026-11-03)
- Multisig vaults on Solana and EVM where every approval is a quantum-resistant signature.

## 1.1.0 (2026-10-30)
- EVM accounts on Ethereum, Base, Arbitrum and Robinhood Chain.

## 1.0.0 (2026-10-22)
- Mainnet: the quantum-resistant Solana account, in the Chrome Web Store and on a USB stick.
