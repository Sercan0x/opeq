<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.png">
  <img alt="opeq" src="assets/logo-light.png" width="480">
</picture>

# opeq

Wallets built to resist quantum computers, on Solana and on Ethereum, Base, Arbitrum, Robinhood Chain, Ink, BNB Chain, Elysium and Arc, plus a Bitcoin wallet and a Bitcoin quantum vault.

[![npm @opeqlabs/sdk](https://img.shields.io/npm/v/@opeqlabs/sdk?label=%40opeqlabs%2Fsdk&color=3ad0ff&logo=npm)](https://www.npmjs.com/package/@opeqlabs/sdk)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/ppddghgloaomicpgkpodjenaogmhhijj?label=Chrome%20Web%20Store&color=3ad0ff&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/opeq-wallet/ppddghgloaomicpgkpodjenaogmhhijj)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-3ad0ff)](LICENSE)
[![X @OPEQLabs](https://img.shields.io/badge/X-%40OPEQLabs-000000?logo=x)](https://x.com/OPEQLabs)

Every Solana wallet today is protected by Ed25519. A large enough quantum computer running Shor's algorithm recovers an Ed25519 private key from its public key, and on Solana the address *is* the public key. opeq replaces that signature with a hash-based one whose security rests only on SHA-256, without any change to the Solana protocol. EVM addresses have the same weakness once they have sent a transaction, so on EVM networks opeq is a smart-contract account that checks the same kind of hash-based signature (with keccak256) on chain.

> **Status: mainnet beta.** The program and the wallet have been through repeated internal adversarial reviews and a full test suite, but no external audit yet. The program can still be upgraded by a single admin opeq wallet with no timelock (see below). Start with small amounts.

## What it does

The wallet runs as a Chrome extension, from a USB stick on Windows, and soon on Android. It offers:

- **Solana and eight EVM networks** from the same 24 words: Ethereum, Base, Arbitrum, Robinhood Chain, Ink, BNB Chain, Elysium and Arc. See [EVM accounts](#evm-accounts).
- **Bitcoin (beta)** from the same 24 words, with one-time addresses that keep public keys off the chain and spends sent privately to a miner. This hides keys from a quantum attacker; it is not post-quantum cryptography. See [Bitcoin](#bitcoin-beta).
- **Swaps** through Jupiter on Solana and Uniswap on EVM, each checked and simulated before signing, and a **bridge** between Solana and the EVM networks through Relay.
- **Multisig** vaults where every approval is a quantum-resistant signature, and a **lock for existing Safe and Squads multisigs** that makes an OPEQ approval required.
- **Token Check and dollar values** on Solana, from CoinGecko data: before you buy a token, the swap screen tells you in plain words whether its creator can mint more or freeze it, how much money sits in its pools, how old they are, how concentrated the holders are and whether the price you get is far from the market. See [Token Check](#token-check-coingecko).
- **RWA (xStocks)** in the Solana swap: tokenized shares, ETFs and gold issued by Backed (Tesla, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Meta, S&P 500, Nasdaq 100, Coinbase, Circle, Robinhood, Strategy, Gold), bought with the same quantum-resistant signature. Each mint is pinned in `web/lib/stocks.js` and checked on chain against Backed's issuer keys; the token check explains that you hold a claim on Backed and that xStocks are not offered to US persons, and the wallet asks once for that confirmation.
- **RWA (Robinhood)** in the Robinhood Chain swap: 19 Robinhood stock tokens (Tesla, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Meta, S&P 500, Nasdaq 100, Coinbase, Palantir, AMD, Micron, Intel, Circle, GameStop, silver, oil and short Treasuries) on Uniswap, signed with the same quantum-resistant key. Each token address comes from Robinhood's stock token factory and is pinned in `web/lib/hoodstocks.js`; before a swap the wallet checks the proxy code and the issuer's pause and block lists on two network sources, and compares the price with each token's Chainlink feed. It only buys stock tokens with ETH, USDG or another stock token, and refuses a buy that pays 10% or more below a Chainlink price that is less than four days old; sells and stale prices get a warning instead.
- **NFTs** on Solana and on Ethereum, Base, Arbitrum, Robinhood Chain, BNB Chain and Elysium: the Tokens tab shows the NFTs in the account, with pictures fetched through rpc.opeq.io from Helius' and Alchemy's image servers only, and hides compressed, spam-flagged and scam-named NFTs behind a button. Plain and Metaplex Core NFTs on Solana and ERC-721 and ERC-1155 NFTs on EVM can be sent with the same hash-based signature; Core ownership is read on chain before signing, and EVM transfers are estimated on chain first. Programmable and compressed Solana NFTs can be viewed but not sent yet.
- **Portfolio** on the home screen: the dollar value of everything in the wallet across Solana, the eight EVM networks and Bitcoin, split by network, with a 7 and 30 day chart that prices what you hold now at each day's CoinGecko price. Stablecoins count as $1; tokens without a reliable price are listed, not guessed.
- **Earn** on Solana: lend USDC or SOL through [Jupiter Lend](https://jup.ag/lend) and earn its interest. The wallet builds the deposit and withdraw instructions itself from the lending program's account seeds, checks them against the market account on chain, bounds the shares it receives and burns, and test-runs every transaction before it asks. The share token (jlUSDC, jlWSOL) sits in the wallet behind its quantum-resistant signature; the lent money sits in Jupiter Lend, a separate protocol whose programs Jupiter can upgrade. The transactions use a frozen lookup table, `BisKNvLBq25quz2ZA8qTpDHG5h56NoMuS9YYeZAEKr82`, holding the 21 Jupiter Lend accounts derived from its seeds; the wallet checks it entry by entry and `node earn_table.mjs verify <table>` does the same.
- **SOL staking** with any validator, where the stake account's stake and withdraw rights both belong to the OPEQ account, so no Ed25519 key can unstake or withdraw it.
- **Bitcoin quantum vault (beta):** lock bitcoin behind hash puzzles instead of a key, on Bitcoin as it runs today, with Espresso Systems' PQSB SegWit design with pins at 88 bits (Standard) or 96 bits (Strong). Since 1.24 each secret sits in a cell of its own as in Espresso's design, which makes solving about 7 times faster, and every withdrawal leaves a forger at most 120 orders of its openings. Withdrawals are solved on your own graphics card before the coins go in; Find my vaults restores a vault from the words alone. See [docs/quantum-v4.md](docs/quantum-v4.md).
- **OPEQ Scan** ([opeq.io/scan](https://opeq.io/scan)): paste a Solana or EVM address and see how much sits behind a public key a large quantum computer could break.
- **Quantum Explorer** ([explorer.opeq.io](https://explorer.opeq.io)): every hash-puzzle lock and spend on Bitcoin and signet, each script matched to its published design and run through Bitcoin's script rules in the browser.
- **AI agents** that pay for services over x402 from the wallet, up to an allowance the token program enforces on chain.
- **DOKO**, futures trading agents you build by talking to your own Claude and run with paper money. See [DOKO](#doko-trading-agents-beta).
- **An SDK** for developers: [`@opeqlabs/sdk`](https://www.npmjs.com/package/@opeqlabs/sdk) (see `sdk/`).

The Solana account itself:

- **A normal Solana address.** Your opeq wallet is a program-derived address with no Ed25519 private key behind it. The only secret is your 24 recovery words, which produce hash-based keys. It receives SOL, holds SPL and Token-2022 tokens, and other programs see it as an ordinary signer.
- **Any program, one signature.** One hash-based signature authorizes a list of instructions to any programs. Tested: SOL transfers, SPL Token, Token-2022, Memo, Associated Token Account creation, Raydium CPMM swaps on devnet, and Jupiter swaps on mainnet.
- **Stable address.** One key tree signs 688 wallet transactions (the program accepts up to 1008; the wallet keeps the rest for safe rekeys and device takeovers). A rekey moves the wallet to a fresh tree; the address and balances stay the same.
- **24 recovery words.** Every tree is derived from one 256-bit master seed shown as standard BIP39 words. The words never change, even after many rekeys, and restore the wallet with no files.
- **Quantum-safe upgrades.** The program's upgrade authority is itself an opeq wallet, so a broken Ed25519 key cannot change the code. On mainnet that authority is `6KX8M2fwCGyMTFodAL2HE1gbhwM5vYzfia2rsjhuHPU8`, the wallet of an admin opeq vault held by the developer on the immutable governance program `2UpwhLHUUS1Uqij7KVdXxLRWjt8yCssdFjB2QG4saRAj`. The developer can upgrade the program and there is no timelock yet.

## Browser extension

**OPEQ Wallet** (mainnet) and **OPEQ Wallet (Devnet)** are Chrome extensions. The source is in `extension/` and shares `web/lib` with the opeq.io web wallet.

- Toolbar popup and a full-tab view, two permissions: `storage` (encrypted vault in IndexedDB, unlocked session in memory, activity log and RPC setting in local storage) and `alarms` (locks an idle session after 10 minutes)
- Mainnet swaps go through Jupiter; the wallet checks every returned instruction against the quote and a pinned pool list, and simulates the signed transaction before sending it
- Network fees are paid by a small Ed25519 fee key derived from the same 24 words. It has no power over the wallet; the wallet tops it up from inside its own signed transactions
- One active copy per wallet: a recovered copy must choose *Use on this device* (a rekey) before it signs, and any other copy then stops signing. This prevents two installs from ever signing the same one-time key
- Build: `python3 build_extension.py` (output in `build/extension`, `--zip` for the store package)

Install the mainnet wallet from the [Chrome Web Store](https://chromewebstore.google.com/detail/opeq-wallet/ppddghgloaomicpgkpodjenaogmhhijj), or build the extension yourself and load `build/extension-mainnet` with *Load unpacked* on `chrome://extensions`. A mainnet build checks the program, its governance and the admin vault on chain:

```
python3 build_extension.py --net mainnet --version 1.10.0 \
  --program HL598vrersxS5AUUV6NyzHgpSyK31xAmqMsqUhxzeKm8 \
  --authority 6KX8M2fwCGyMTFodAL2HE1gbhwM5vYzfia2rsjhuHPU8 \
  --gov 2UpwhLHUUS1Uqij7KVdXxLRWjt8yCssdFjB2QG4saRAj \
  --admin-state 3AMt6BShy2aigE8hRAAnrHsPR4kedNjbtGo2tCxKuJTp \
  --vault-program 3qjjDf8MdqDTFmBm3zJfKFqZKbZ5xgZM1ntGYVeqEuHB \
  --rpc https://api.mainnet-beta.solana.com
```

The build is reproducible: with `--rpc https://rpc.opeq.io` instead, `build/extension-mainnet` matches the package submitted to the store for the same version file for file. To compare it with your own install, Chrome keeps the store copy in its profile folder under `Extensions/ppddghgloaomicpgkpodjenaogmhhijj/1.10.0_0` (on Windows `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Extensions\...`). The store adds its own `_metadata` signature folder, adds store fields such as `update_url` to `manifest.json`, and re-encodes the icon images, so leave those out:

```
diff -r --exclude=_metadata --exclude=manifest.json --exclude=icons build/extension-mainnet <installed folder>
```

A self-built copy has its own extension id, and `rpc.opeq.io` will only serve the store build. Set your own mainnet RPC in the Keys tab (the wallet checks that it really is mainnet). The words, the vault and every signature stay on your machine either way.

## Android app (in progress)

The Android app runs the same wallet code as the mainnet extension inside a full-screen WebView. The wallet files ship inside the APK and load from a private `https://app.opeq.io` origin that exists only in the app (it has no DNS record), so no server can change the code a phone runs. The app has one permission, `INTERNET`, blocks screenshots and screen recording, turns off backups, file access and JavaScript bridges, and opens outside links in the phone's browser. It needs an Android System WebView with Ed25519 support (Chrome 137 or later) and shows an update screen on older ones.

There is no Android SDK, Gradle or Java in this repository either. The APK is written by plain Python:

| File | Purpose |
|---|---|
| `dex.py` | Dalvik bytecode assembler and DEX writer |
| `axml.py`, `arsc.py` | binary `AndroidManifest.xml` and resource table writers |
| `apk.py` | zip writer with alignment and APK Signature Scheme v2 (ECDSA P-256) |
| `build_android.py` | the activity and WebView client, Android wording, icon, build |
| `android/` | the `chrome.storage` stand-in and phone layout |
| `test_android.py` | decodes the DEX, manifest, resources and signature independently |

```
python3 build_extension.py --net mainnet --version 1.0.0 ... --rpc https://rpc.opeq.io
python3 build_android.py --wallet --out build/opeq-android.apk --new-key
```

`--new-key` creates `~/.opeq-android-key.pem` once. Keep a copy offline: Android only installs updates signed by the same key. `--allow-screenshots` makes a test build (the file name must contain `test`).

## USB edition (beta)

The USB edition runs straight from a USB stick on Windows: plug it in, double-click `OPEQ`, and the wallet opens in its own Chrome or Edge window. Nothing is installed and the store extension is not involved. It is built from the mainnet extension by `build_usb.py`:

- `OPEQ.cmd` starts `app/opeq.ps1` with PowerShell. Windows blocks downloaded scripts by default, so the launcher passes `-ExecutionPolicy Bypass` for that one run; it changes no system setting.
- `opeq.ps1` listens on `127.0.0.1:47821` only. It serves the wallet files and reads and writes `data/opeq-wallet.json` on the stick. Every launch makes a random token that the page must send; requests with another `Host` or `Origin` are refused before any body is read, each connection gets 2 seconds in total, and writes go to a temporary file that replaces the wallet file in one step (a half-written save is recovered on the next start).
- The browser opens with `--app` and a throwaway profile in `%TEMP%` with password saving off, deleted when the window closes. Pulling the stick out closes the window.
- The vault, the one-time key counter, the activity log and settings all live in that one file. There is no "stay unlocked" copy, the wallet locks after 3 minutes without activity or 2 minutes in the background, the vault password is stretched with 2,000,000 PBKDF2 rounds, and a custom RPC is kept for the session only.
- `OPEQ.cmd` and `opeq.ps1` notice when they run from inside the zip and say to extract it first. The page warns when the folder sits on the computer's own drive instead of a stick, and the activation screen checks the activation address every few seconds and says when the SOL has arrived.
- A one-time key whose transaction or rekey expired is burned on chain (in every edition), so once the burn lands a wallet file that is later copied or rolled back cannot sign with it again. Each save carries a counter, and if the stick was pulled in the middle of a save, OPEQ keeps whichever copy is newest when it starts. The wallet file also remembers the stick's volume serial and warns when it shows up on a different stick.

### Code check

The stick carries code as well as the wallet, so a computer with malware could change the code on the stick. At every start `opeq.ps1` hashes every file in the OPEQ-USB folder except `data/` and compares them with `https://opeq.io/usb/<version>.json`, which `build_usb.py --release` writes to `web/usb/` and the site deploy publishes. If any file differs, an extra file appears, or the version is not an official one, the local server itself refuses to open the wallet file and shows only a warning page listing the files. When a newer release is listed in `web/usb/latest.json`, the stick says so at start. This catches untargeted changes; it runs from the stick itself, so a careful attacker can change the check too. The README on the stick tells users to plug it only into trusted computers and recommends a stick with a write-protect switch.

The key is still opened on the computer for the moment of signing, so this protects a wallet at rest, not against malware running on the computer while you sign. A hardware signer is a separate, later step.

```
python3 build_usb.py --zip --release
```

This writes `build/OPEQ-USB/` (`OPEQ.cmd`, `app/`, an empty `data/` and `README.txt` with the steps), `build/OPEQ-USB.zip` and `web/usb/<version>.json`. `--release` refuses an extension build older than the sources and never rewrites a check list that already exists; without it the build is a test build and writes no check list. The zip is reproducible: the same commit always gives the same SHA-256.

## How it works

| Piece | Choice |
|---|---|
| One-time signature | WOTS+ with n = 16 bytes, w = 256 (16 message + 2 checksum chains, 288-byte signature) |
| Many-time key | Merkle tree of height 10 over 1024 one-time keys (160-byte auth path), last 16 leaves reserved for rekey |
| Hashing | SHA-256 truncated to 16 bytes, tweaked with a per-account public seed and an address field, in the style of SPHINCS+ / SLH-DSA |
| Security target | about 128-bit classical and 64-bit quantum per one-time key, the same category as SLH-DSA-128 |
| Signed message | randomizer, domain tag, program id, account id, epoch, leaf, expiry slot, every inner instruction (program, accounts, flags, data), salt |
| Cost | the client grinds a 32-bit salt so verification needs about 1275 hash steps: roughly 160k compute units for a transfer, 200k for a Raydium swap |

On chain there are two addresses per wallet:

- a **state** account owned by the program (Merkle root, public seed, next leaf, epoch), and
- the **wallet** itself, a data-less PDA that the program signs for with `invoke_signed` after a valid signature.

The program checks the expiry slot, refuses any leaf below the on-chain counter, recomputes the message digest from the instruction it received, verifies the WOTS+ chains and the Merkle path, advances the counter, and only then performs the CPIs.

Transaction fees are still paid by an ordinary Ed25519 account. Breaking that key costs its owner the fee balance, never the opeq wallet.

## Built from scratch

There is no Rust, LLVM or Solana CLI in this repository. Everything is plain Python 3:

| File | Purpose |
|---|---|
| `wots.py` | WOTS+ and the Merkle tree |
| `protocol.py` | wire format, digests, state layout |
| `asm.py` | sBPF v3 assembler and strict ELF writer |
| `program.py` | the on-chain program, written in assembly through `asm.py` |
| `emu.py` | an sBPF interpreter with Solana syscalls, CPI checks and compute-unit accounting |
| `refmodel.py` | reference model of the program, used as a test oracle |
| `test_emu.py` | program tests and differential fuzzing against the reference model |
| `test_client.py` | client tests against a fake chain that runs the real program in the emulator |
| `deploy.py` | upgradeable loader deploy and upgrade |
| `v0.py` | versioned transactions and address lookup tables |
| `keystore.py` | scrypt + AES-256-GCM key storage with a whole-file HMAC |
| `mnemonic.py`, `wordlist.py` | 24-word recovery phrase (BIP39 English list) and per-epoch tree derivation |
| `opeq.py` | command line client |
| `token_demo.py`, `swap_demo.py` | token and Raydium demos |

The emulator's compute-unit count matched devnet within 0.05%.

## Quick start (devnet)

Requirements: Python 3.10+ and the `cryptography` package.

```
python3 test_emu.py          # program tests + fuzzing
python3 test_client.py       # client tests on a simulated chain

python3 deploy.py newkey                 # fee payer, fund it from faucet.solana.com
python3 program.py build/opeq.elf
python3 deploy.py deploy --elf build/opeq.elf --program-key opeq-program.json

python3 opeq.py keygen --program <PROGRAM_ID>      # shows 24 words, then asks for a password
python3 opeq.py init
python3 opeq.py status
python3 opeq.py send --to <ADDRESS> --sol 0.01
python3 opeq.py rekey
python3 opeq.py backup                               # show the 24 words again
python3 opeq.py recover --program <PROGRAM_ID> --vault restored.json
```

The vault file holds the encrypted master seed. Keep one copy in use at a time: two machines signing from the same file can reuse a one-time key. `recover` reads the on-chain counter and skips 64 keys, and `restore` does the same for an older copy of a vault file.

## EVM accounts

On Ethereum, Base, Arbitrum, Robinhood Chain, Ink, BNB Chain, Elysium and Arc the wallet is a smart-contract account (`evm/src/OpeqAccount.sol`) created by an ownerless factory at `0xa9993f90af137adc80c70814d27fe4ecc773b50b`, the same address on all eight networks. The account holds the funds and accepts a call only with a valid one-time signature.

- **Signature:** WOTS+ as on Solana (n = 16 bytes, w = 256, 18 chains) with keccak256 instead of SHA-256, plus a Merkle path: 448 bytes per proof. Trees of 1024 keys; keys 0 to 959 sign calls, 960 to 1023 are kept for rekeys and device takeovers.
- **One address everywhere:** an identity tree fixes the address on every network, and each network gets its own key trees, so a one-time key is never used on two networks.
- **Deadline:** every signature names a deadline at most one hour ahead, checked on chain.
- **Gas:** a secp256k1 gas key derived from the same 24 words pays gas only and has no power over the account. A send costs about 170,000 to 200,000 gas. On Arc, gas is paid in USDC, Arc's own coin (18 decimals); its USDC token interface shows the same balance, so the wallet does not list it as a separate token.
- **Lying RPC:** the wallet reads account state from two independent sources and refuses to sign when they disagree.
- The contracts are immutable and have no owner.

## Bitcoin (beta)

Bitcoin cannot check a hash-based signature today, so OPEQ cannot give a Bitcoin address the protection its Solana and EVM accounts have. A quantum computer needs a public key to forge a Bitcoin signature, so the wallet makes sure no key it uses is ever on the chain while coins sit behind it. `web/lib/bitcoin.js` (`extension/btc.js` for the screen):

- Keys come from the same 24 words through the standard BIP39 seed, on a fully hardened path: `m/84'/0'/0'/0'/i'` for receiving and `m/84'/0'/0'/1'/i'` for change (`1'` instead of the second `0'` on signet). One revealed key gives nothing about the others. The descriptor `wpkh(xprv/84h/0h/0h/0h/*h)` (and `/1h/*h`) opens the same wallet in Bitcoin Core.
- Only native segwit P2WPKH (`bc1q`) addresses, which show a hash of the key. Never Taproot, whose address is the key itself.
- Each address receives once. A spend takes every coin on every address it touches, so no coin is left behind a key that the spend made public, and change goes to a fresh address on the change branch, which is never shown for receiving.
- Coins that land on an address that already spent are flagged as exposed and moved first, or with one tap to a fresh address.
- On mainnet spends go privately to the MARA pool through Slipstream by default, so the key is not in the public mempool before the transaction is in a block. This trusts that pool not to attack, and it is slower: the pool finds a block every few hours. Plain broadcast to mempool.space is the other choice.
- Coin and fee data come from both mempool.space and blockstream.info. Before signing, every coin is checked against its funding transaction, fetched raw and hashed locally, so its amount and address cannot be misreported. An address the two servers disagree about is counted but never spent from, so neither a hidden coin nor a planted one can make a spend leave coins behind a revealed key. Only confirmed coins are spent, apart from the wallet's own change.
- Every signed spend is recorded before it is sent, shared by every window of the wallet, and its coins and change address stay reserved until the network shows them gone. A spend sent privately is only released if both the coin servers and the miner say they never saw it, three days on. The addresses a spend reveals are remembered, so a coin that arrives there later is flagged at once.

Tests: `web/test/t_bitcoin.mjs` (RIPEMD-160, BIP173, BIP350, BIP32, BIP39 and BIP143 vectors, the spending rules) and `web/test/e2e_btc_signet.mjs` (a real spend on signet).

### Quantum tripwire

The day a quantum computer can break a Bitcoin key, it will start with the millions of coins whose public keys are already on the chain. OPEQ watches for that moment and puts every OPEQ Bitcoin wallet into a safer mode when it comes. `web/lib/tripwire.js`:

- **Tripwire coins nobody can spend.** Each tripwire key is the first point on secp256k1 whose x coordinate is `SHA-256("OPEQ quantum tripwire v1/<index>/<counter>")`. Nobody chose a private key, so nobody knows one, and anyone can check that with `python3 verify_tripwire.py`, which derives the same keys and addresses without any OPEQ code:
  - `bc1qzzq5nqfej245rq7zu6gekdzq7n74hzmy6t5pfu`
  - `bc1qzax5cg8ew5ew5x4wymqza69tnalh0el0uacs38`
  - `bc1qcn2phdphfgfdzhxxjnylc7dp3d3rtewqlw5mwx`

  Coins sent there can only move if someone solves the discrete logarithm of a key nobody holds. If one moves, a quantum computer exists.
- **Satoshi's coins.** It also watches the 50 BTC coinbase outputs of blocks 1 to 8 and 10 to 12, which have sat untouched behind public keys since 2009. One moving is a watch (their owner could move them); two are an alarm.
- **What the wallet does.** It checks at most every six hours, through both coin servers, and keeps the result. On an alarm it shows a warning, turns public sending off so spends go privately to a miner only, and points to any exposed coins to move. A move reported by either server raises the alarm; only *Check again*, with both servers answering and agreeing that nothing moved, clears it.

Tests: `web/test/t_tripwire.mjs`.

### Ownership seals

Satoshi wrote in 2010 that if SHA-256 ever broke, Bitcoin could agree on the honest chain from before the trouble started, lock that in, and continue. A quantum computer breaks Bitcoin's signatures, not SHA-256. If Bitcoin answers by freezing coins whose keys a quantum computer could forge, their owners will need to prove the coins were theirs before that day. OPEQ makes that proof for every address that holds coins, automatically. `web/lib/seal.js` and `web/lib/ots.js`:

- **The PACT/v1 construction** from Paradigm's May 2026 proposal. For each address the wallet signs the four-line PACT message (`PACT/v1: Bitcoin quantum-sunset proof of address control`, `network=`, `scriptPubKey=`, `salt=`) with a BIP-322 full signature, and computes `commitment = SHA256("PACT/v1 commitment" || salt || SHA256(signature))`.
- **Nothing extra to back up.** The salt is `SHA256("OPEQ PACT salt v1" || private key || scriptPubKey)` and the signature uses RFC 6979 nonces, so the same 24 words rebuild every message, signature and commitment exactly.
- **Only the commitment leaves the device.** It goes to the OpenTimestamps calendars `a.pool` and `b.pool.opentimestamps.org`, which put it into a Bitcoin block within a few hours at no cost to the user. The commitment shows nothing about the address, the key or the coins. The wallet later fetches the completed proof only from the fixed list of calendar servers behind those pools (`alice` and `bob.btc.calendar.opentimestamps.org`, `finney.calendar.eternitywall.com`, `btc.calendar.catallaxy.com`), never follows a redirect, accepts only a single short path ending in one Bitcoin block from this era, and marks a seal written into Bitcoin only when that path reaches the merkle root of the block as reported by both mempool.space and blockstream.info.
- **Recovery kit.** *Save recovery kit* writes each seal's address, message, salt, commitment and `.ots` proof to a file. The signatures are left out, so the file never shows a public key; when the quantum alarm is on the kit includes them.

A seal is evidence, not protection. It helps only if Bitcoin adopts a rescue rule that accepts proofs of this kind, which no rule does today, and PACT itself is a proposal, not a standard. Seals made on one device live in that device's storage and in the kit file.

Tests: `web/test/t_seal.mjs` (the BIP-322 test vectors for message hash, `to_spend` and `to_sign`, an independent ECDSA check that also accepts the published BIP-322 signature, the OpenTimestamps format and calendar handling).

## Multisig (beta)

A multisig is optional. A normal wallet works exactly as before; a multisig is a separate shared account that several OPEQ wallets control together. Every owner is an OPEQ wallet or OPEQ account, never a plain Ed25519 or ECDSA key, so each approval is a quantum-resistant one-time signature from that owner's own wallet.

- **Solana:** the separate program `msig_program.py` (hand-written sBPF, reference model `msig_ref.py`, tests and differential fuzzing in `test_msig.py`). A multisig has an ID (`["m", creator, nonce]`) and a deposit address (`["v", multisig]`) that holds the funds. Owners are OPEQ wallet addresses of the mainnet wallet program, up to 8. Proposals store the full instructions on chain; owners approve a proposal by its id and content hash, and any owner can execute it once enough approvals are in. Owner and threshold changes are proposals too and void every pending proposal.
- **EVM:** `evm/src/OpeqMultisig.sol` and `evm/src/OpeqMultisigFactory.sol`. Only OPEQ accounts (checked by code hash) can be owners. The vault address depends only on the owners, the threshold and a nonce, so it is the same on every network; funds sent to it on another network can be recovered by deploying the same configuration there. The contracts are immutable.

| | Address |
|---|---|
| Solana multisig program (mainnet) | `3qjjDf8MdqDTFmBm3zJfKFqZKbZ5xgZM1ntGYVeqEuHB` |
| Its code sha256 | `83ff2e876a98bccc62080f739792860c0b964355b9848c0cf6695dee28fc222c` |
| Its upgrade authority | `6KX8M2fwCGyMTFodAL2HE1gbhwM5vYzfia2rsjhuHPU8` (the admin opeq wallet) |
| EVM multisig factory (Ethereum, Base, Arbitrum, Robinhood Chain) | `0x260e85a98575012b816605b0feacb6cfdde78cef` |
| Solana multisig program (devnet) | `8kP9V6jqA2vArHNjXTLXJUG9p2wBte7ZxXYuEJYuiNWN` |

The Solana multisig program stays upgradeable by the admin opeq wallet during the beta and will be made immutable after the external audit. Its code is reproducible: `python3 msig_program.py --opeq HL598vrersxS5AUUV6NyzHgpSyK31xAmqMsqUhxzeKm8 --out vault.elf` prints the hash above. The multisig has had internal reviews only; start with small amounts.

## Safe and Squads lock (beta)

Teams that already keep funds in Safe or Squads can keep them there and make an OPEQ approval required. The funds never move into OPEQ; the existing multisig simply cannot act without a quantum-resistant signature from an OPEQ wallet. The wallet shows each pending transaction in plain words before you approve it.

- **Squads (Solana):** no new program. Your OPEQ wallet address joins the Squads v4 multisig (`SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`) as a member with only the Vote permission, and the threshold is set so the other members cannot reach it alone. The wallet votes through the OPEQ program like any other call. It checks that the lock holds (your vote is needed, no config authority, no transaction approved before the lock that could still run) and warns when a settings change would remove it. OPEQ cannot list spending limits or token delegates, so the team must make sure there are none. Library `web/lib/squads.js`, devnet tests `test_squads.mjs` and `test_squads_attack.mjs`.
- **Safe (EVM):** `evm/src/OpeqSafeGuard.sol`, a Safe transaction guard installed once per network through the standard CREATE2 deployer, at the same address everywhere. The Safe sends three transactions from the Safe app: remove the fallback handler, save the guard settings (OPEQ approvers, approvals needed, a recovery delay of 7 to 90 days), and turn the guard on. From then on every Safe transaction needs approval from OPEQ accounts for that exact Safe transaction hash. Approvers must be OPEQ accounts (checked by code hash), so no approval relies on an ECDSA key, and changing the settings voids every earlier approval. Until the settings are saved the guard lets transactions through, so a setup done in the wrong order never freezes the Safe. The guard refuses Safes with modules or a fallback handler, because both could move funds or sign messages around it. If every OPEQ approver loses access, an owner can ask for a recovery that runs after the delay unless an approver cancels it; each owner holds at most one request, and requests not used within 30 days after they become ready expire. The lock covers Safe transactions only: token allowances given before the lock keep working, so revoke the ones you do not need. Works with Safe 1.3.0, 1.4.1 and 1.5.0. The wallet computes the Safe transaction hash itself and approves only when it matches the hash shown in the Safe app. Library `web/lib/safeguard.js`, Base mainnet fork tests `evm/test_safeguard.mjs` and `evm/test_safeguard_attack.mjs`.

The guard has had internal reviews only. Start with small amounts.

## AI agents (beta)

An AI agent can pay for services over x402 while the money stays in the OPEQ wallet. The wallet gives an ordinary agent key a spending limit on one token, signed once with a one-time key, and the token contract refuses anything above it. Remove the limit with one more signature.

- **Solana:** an SPL Token `ApproveChecked` on the wallet's token account. The agent pays with standard x402 `exact` transactions straight from that account (the agent signs as a delegate, the facilitator pays the network fee). The agent key holds no SOL and no tokens, and payments use no one-time keys.
- **EVM (Ethereum, Base, Arbitrum, Robinhood Chain, Ink, Elysium):** an ERC-20 `approve` to the agent's address. The OPEQ account contract cannot sign EIP-3009 itself, so the agent takes what it needs with `transferFrom` (it needs a little gas for that) and pays x402 `exact` (EIP-3009) from its own address. Tokens the agent has taken sit on that address until it pays.
- The most a stolen or quantum-broken agent key can move is the limit left. On Solana a token account has one delegate at a time, so a new agent replaces the old one; on EVM each agent has its own limit, and the wallet keeps a local list of the agents it allowed.
- On Solana, agent payments are read from the chain and shown in Activity.
- Agents build payments with the SDK (`AgentKey` and `payX402` on Solana, `EvmAgentKey`, `pullForAgent` and `payX402Evm` on EVM). It pays only in the configured token, never more than the per-request cap, and refuses requests for another network.
- Multisig and Squads reviews show token allowances, revokes and authority changes in plain words.

Library `web/lib/agent.js` and `web/lib/agentevm.js`. Tests: `test_allowance_preview.mjs`, `sdk/test/e2e_agent_devnet.mjs` (Solana devnet, settles through the x402.org facilitator), `evm/test_agentevm.mjs` (anvil) and `evm/e2e_agent_sepolia.mjs` (Base Sepolia with a real OPEQ account, settles through the x402.org facilitator).

## DOKO trading agents (beta)

DOKO lets anyone build a futures trading agent by talking to their own Claude. It runs with paper money only and never touches a wallet.

- **Connect:** in Claude, open Plugins, choose Add custom connector and paste `https://doko.opeq.io/mcp`. Sign-in is OAuth 2.1 with dynamic client registration and PKCE, for Claude only, with no email or password.
- **Rules, not AI, at run time:** Claude writes each agent as a JSON rule (long and short entries and exits, leverage 1x to 125x, margin, stop loss, take profit) over 140 indicators, 29 candle patterns and 10 timeframes, on any Hyperliquid coin, with up to three other coins as filters. Once the user approves it, the rule runs as fixed math on closed candles.
- **Honest tests:** backtests charge fees and slippage on both sides, hourly funding taken from the position's margin, and isolated-margin liquidations. Stops, take profits and liquidations fire inside the candle, the worse one first. Settings search and the random strategy search score on the first 65% of the history and keep only what also holds on the last 35%. Deep tests use stored Coinbase hourly history back to June 2021.
- **Live:** a Durable Object follows the Hyperliquid order book over WebSocket and closes positions the moment a stop, take profit or liquidation price is touched. A cron advances every running agent on each closed candle.
- **Dashboard:** [opeq.io/doko](https://opeq.io/doko) shows each account its own agents, positions and trades. Claude can hand out a one-time login link for another browser.

Code: `doko/worker.js` (MCP server, OAuth, live watcher, cron), `web/lib/bot.js` (futures engine), `web/lib/indicators.js`, `web/lib/discover.js`, `web/lib/optimize.js`, `web/lib/market_hl.js`. Tests: `test_bot.mjs`, `test_indicators.mjs` (including a no-look-ahead check on every indicator output), `doko/test_e2e.mjs` and `doko/test_attack.mjs` (81 attack cases against a running server). Deploy: `deploy_doko.py`.

## Bridge (beta)

The wallet can move funds between Solana and the eight EVM networks through [Relay](https://relay.link). OPEQ takes no fee; Relay's own fee is shown before you sign.

- **Assets:** the native coin (SOL, ETH, BNB; HYPE into Elysium only), and USDC between Solana, Ethereum, Base, Arbitrum, Ink, BNB Chain, Elysium and Arc. On Arc, USDC is the network's own coin; the bridge moves it through its USDC token interface (`0x3600000000000000000000000000000000000000`, 6 decimals), which spends the same balance. Robinhood Chain bridges ETH only.
- **Only to yourself:** funds always go to your own OPEQ address on the other network. That account must exist there first (activated on Solana, Set up on EVM).
- **The wallet builds the deposit itself.** It sends to Relay's fixed deposit contract (EVM `0x4cd00e387622c35bddb9b4c962c136462338bc31` on every EVM network, non-upgradable; Solana program `99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2`) with you as the depositor, and requires the deposit Relay suggests to match its own byte for byte.
- **The order is checked before signing:** receiver, refund addresses, assets, amounts, slippage (at most 3%), deadline, no extra fees and no extra calls on the destination. Anything else is refused and nothing is signed.
- **Trust:** the deposit is signed with a quantum-resistant one-time key. Delivery on the other network is done by Relay and is not quantum-resistant; until Relay delivers, usually within seconds, you rely on Relay. Relay has committed to refund bridges that do not complete.
- Source: `web/lib/relay.js` (quote checks and deposit building), `web/test/t_relay.mjs` (live checks, including tampered quotes), `extension/bridge.js` (UI).

## EVM swap (beta)

The Swap tab on Ethereum, Base, Arbitrum, Robinhood Chain, BNB Chain and Elysium swaps the network's coin, a pinned dollar stablecoin (USDC on Ethereum, Base, Arbitrum and Elysium; USDG on Robinhood Chain; USDT on BNB Chain) and tokens you added through Uniswap v3. Ink is left out: its Uniswap v3 pools have no liquidity. OPEQ takes no fee.

- **Pinned contracts:** SwapRouter02 and QuoterV2 addresses and keccak code hashes are fixed per network in `web/lib/uniswap.js`, checked on both RPC sources before every swap, together with the router's WETH9. The Robinhood Chain deployment was compared byte for byte with Arbitrum's: only the immutables differ. The BNB Chain and Elysium addresses come from Uniswap's own SDK address list, and their factory and WETH9 were checked on chain.
- **Two-source price:** both sources quote every route (four fee tiers, plus two hops through WETH) at the same block. Any route where they disagree by more than 0.5%, or that only one of them answers, makes the swap refuse, so one lying source can't lower the minimum or steer the route.
- **Test run:** before signing and again after confirming, the whole batch is run as the account on both sources with `eth_call` and a code override (`evm/sim/OpeqSim.sol`, never deployed). It measures the real gas and what actually arrives, and refuses if less than the minimum would arrive. rpc.opeq.io allows exactly one code override per call for this.
- **Built by the wallet:** approve(0), approve(exact amount), `multicall(deadline, [exactInput(Single) with amountOutMinimum, unwrapWETH9 or straight to the account, leftover WETH swept back, refundETH])`, approve(0), all in one atomic `execute`. The deadline is 5 minutes on Ethereum and BNB Chain and 10 elsewhere, and also caps the signature's own deadline.
- Tests: `web/test/t_uniswap.mjs` against a fork (`anvil --fork-url https://mainnet.base.org --port 8551 --chain-id 8453`).

## Token Check (CoinGecko)

Built from 1 December 2026 for the CoinGecko x Superteam Long Tail hackathon, as a new feature of the existing wallet. Everything below is new; the rest of this README describes the wallet it lives in.

**What it does for the user**

- **Before you buy a token**, the Jupiter swap screen shows a short card: whether the token's creator can still mint more or freeze your balance, whether it looks like a honeypot, how much money sits in its pools and how old the main pool is, how much of the supply the 10 largest holders own, the creator's share, and whether more people sold than bought in the last day. Each point is one plain sentence and a coloured dot. A token CoinGecko has never seen is called out as such. Who can mint or freeze the token, and Token-2022 extras such as transfer fees, transfer hooks, pauses and permanent delegates, are also read straight from the mint account on Solana, including powers the issuer has not used yet; when CoinGecko and the chain disagree, the more alarming answer wins.
- **A market price check on every swap.** The wallet compares the dollar value of what you pay with the dollar value of what you get. A gap of 3% or more shows a warning; a gap of 25% or more stops the swap before anything is signed. The review screen shows both values.
- **Your balance in dollars.** The wallet shows the dollar value of your SOL and of each token, including small tokens that only trade on Solana DEXes, and says how many tokens have no price.

| Balance in dollars | A token you can trust | A token you should not buy | Market value in the review |
|---|---|---|---|
| <img src="assets/token-check-home.png" width="200" alt="OPEQ home screen with the SOL balance and its dollar value from CoinGecko"> | <img src="assets/token-check-safe.png" width="200" alt="Green token check for BONK"> | <img src="assets/token-check-risky.png" width="200" alt="Red token check for a fake MONERO token"> | <img src="assets/token-check-review.png" width="200" alt="Swap review showing the market value of both sides"> |

Demo video (1:51): https://x.com/Sercan0x/status/2131813854476652766

**How CoinGecko API is used**

The API key never reaches the browser. `rpc/worker.js` (the Cloudflare worker behind `rpc.opeq.io`) holds it as a secret and serves three routes to the wallet:

| Route | CoinGecko endpoints | Cache |
|---|---|---|
| `POST /prices` | `/onchain/simple/networks/solana/token_price/{addresses}` for Solana tokens, `/simple/price` for coins | 60 s per token |
| `POST /token-check` | `/onchain/networks/solana/tokens/{address}/info` (mint and freeze authority, honeypot, holders, top 10 share, creator share) and `/onchain/networks/solana/tokens/{address}/pools` (liquidity, pool age, 24 h buys and sells) | 120 s per token |
| `POST /history` | `/coins/{id}/market_chart` and `/coins/solana/contract/{address}/market_chart`, 30 days, daily, for the portfolio chart (Solana tokens only after they got a price from `/prices`) | per token per day, 6 h |

Only known wallet origins can call them, each address is rate limited, and the worker caches every answer so many users looking at the same token cost one call. If CoinGecko does not answer, Solana prices fall back to Jupiter's price API and the wallet keeps working without dollar values or the card. `web/lib/prices.js` turns the data into the sentences and the price check, and `web/lib/portfolio.js` builds the portfolio total and chart. Neither has network access of its own beyond these routes. Data is credited to CoinGecko wherever it is shown.

**How Solana is used**

The card and the price check sit inside the wallet's Jupiter swap flow on Solana mainnet. The swap itself is signed by the user's OPEQ wallet, a Solana program-derived address whose every transaction carries a hash-based one-time signature instead of Ed25519, so the account stays safe from a future quantum computer. Token balances come from the user's SPL and Token-2022 accounts on Solana.

**Setup**

1. Put a CoinGecko API key on one line in `~/.opeq-coingecko-key` (`chmod 600`). A free Demo key works too: write it as `demo:CG-...`. See `.env.example`.
2. Deploy the worker: `python3 deploy_rpc.py` adds the key as the `COINGECKO_KEY` secret.
3. Build the extension: `python3 build_extension.py --net mainnet ...` (see Mainnet deployment) and load `build/extension-mainnet` as an unpacked extension, or install OPEQ Wallet from the Chrome Web Store.
4. Open the wallet, go to Swap, pick a token to receive and enter an amount. The card appears under the quote.

Tests: `web/test/t_prices.mjs` covers the sentences and the price check.

## Mainnet deployment

| | Address |
|---|---|
| Program | `HL598vrersxS5AUUV6NyzHgpSyK31xAmqMsqUhxzeKm8` |
| Upgrade authority (an opeq wallet) | `6KX8M2fwCGyMTFodAL2HE1gbhwM5vYzfia2rsjhuHPU8` |
| Governance program (immutable) | `2UpwhLHUUS1Uqij7KVdXxLRWjt8yCssdFjB2QG4saRAj` |
| Admin vault state | `3AMt6BShy2aigE8hRAAnrHsPR4kedNjbtGo2tCxKuJTp` |
| Swap lookup table (frozen) | `FqmZkMZWoA3Z5c5epD9M1PSDts44iBojrqGyxE6xcJEq` |
| Program code sha256 | `b16442593877287bd4078207ef663a79cc1f3e555f957db39d547db5750e7893` |
| Multisig program | `3qjjDf8MdqDTFmBm3zJfKFqZKbZ5xgZM1ntGYVeqEuHB` |
| Multisig program code sha256 | `83ff2e876a98bccc62080f739792860c0b964355b9848c0cf6695dee28fc222c` |
| EVM account factory (all eight EVM networks) | `0xa9993f90af137adc80c70814d27fe4ecc773b50b` |
| EVM multisig factory | `0x260e85a98575012b816605b0feacb6cfdde78cef` |

The code is reproducible: `python3 -c "import program, hashlib; print(hashlib.sha256(program.build().elf()).hexdigest())"` prints the hash above, and the on-chain program data matches it byte for byte.

## Devnet deployment

| | Address |
|---|---|
| Program | `424ckcA6GGswYmQbrGjQmzdfhk4G9eB2zD1gK8xLw7sN` |
| Upgrade authority (an opeq wallet) | `FoWCn5Rj4jPuMLqpUSQ7KkQrMK5RhFNNhzs6ZLsxxzdm` |

## Open items

- upgrade governance: a timelock or an immutable program ([#3](https://github.com/Sercan0x/opeq/issues/3))
- three external audits: the Solana program, the EVM contracts, and the wallet and SDK ([#2](https://github.com/Sercan0x/opeq/issues/2))
- the Android app on Google Play ([#1](https://github.com/Sercan0x/opeq/issues/1))
- multisig in the SDK ([#4](https://github.com/Sercan0x/opeq/issues/4))
- done 2026-10-19: mainnet deployed with fresh program keys; the governance program is immutable and holds the admin vault
- done 2026-10-12: the live devnet program runs v1.1, which caps a signature's expiry at 300 slots ahead on chain so no client can ever emit a non-expiring authorization. It was upgraded through its own quantum-signed exec (transaction `5fYWB4XrtyUvStFVPU5qD9c8iWjpFtBJ4LqSFJzthN7Swd6svEcdB7jJ6AVbakG9fevstDLJMbT55amsvMLw8GAD`), after the same self-upgrade path was rehearsed on test program `9MPeZzh3rdpJA88AtZ26j5yrDwcsdzWCzJ4jWoEQhBnG`

## License

Apache License 2.0, see [LICENSE](LICENSE). The license covers the code only. The opeq name and logo are not licensed for use by other projects.
