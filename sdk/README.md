# @opeqlabs/sdk

Quantum-resistant accounts for Solana, Ethereum, Base, Arbitrum, Robinhood Chain, Ink, BNB Chain, Elysium and Arc, x402 payments for AI agents under a spending limit the token contract enforces, and Bitcoin with hidden keys, private sending, a quantum tripwire, ownership seals and the quantum vault, which locks bitcoin behind hash puzzles instead of a key.

An OPEQ account is controlled by hash-based one-time keys (WOTS+ in a Merkle tree of 1024 keys) instead of an elliptic-curve key. A quantum computer that breaks Ed25519 or secp256k1 does not break it. This SDK lets you create those accounts, sign with them and verify their signatures from your own code.

It is the same code the OPEQ wallet runs. `src/` is copied byte for byte from the wallet's library by `build_sdk.py`, and the test suite fails if the two ever differ. It has no dependencies.

## Status

**Not yet externally audited.** The audits planned for the wallet will cover this SDK too.

**Upgrade authority.** The Solana program (`HL598vrersxS5AUUV6NyzHgpSyK31xAmqMsqUhxzeKm8`) can still be upgraded by the OPEQ team. The plan is to give that up after the audits. The program cannot move funds on its own: every transfer needs a one-time signature from the account's own key tree. The EVM account and factory contracts are not upgradeable.

## Install

```
npm install @opeqlabs/sdk
```

Node.js 20 or later, or any current browser. In Node, use `FileStore`; in a browser, `IdbStore`. Both refuse to move a key counter backwards.

On Node.js 26, use 26.15.1 or later. Earlier 26.x releases have a critical `JSON.parse` bug ([CVE-2026-143945](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)) that a malicious RPC server could use to crash your process, since the SDK parses RPC answers with it. Node.js 20, 22 and 24 are not affected.

## The one rule

**A one-time key must never sign twice.** The SDK enforces this for you:

- Every store refuses to move a key counter backwards.
- `FileStore` locks its folder, so two processes cannot use the same wallet at once. The folder must be on a local disk, owned by you and closed to other users (`chmod 700`); a shared, network or synced folder defeats the lock.
- Signing jobs inside one process run one at a time.

What the SDK cannot see is a second copy somewhere else. If the same 24 words are used on another device, that device must call `useHere()` first. It moves the account to a fresh key tree, and the old copy stops signing. Never restore a store from a backup to continue signing; recover from the words and call `useHere()` instead.

## Solana

```js
import { Vault } from "@opeqlabs/sdk";
import { FileStore } from "@opeqlabs/sdk/filestore";

const store = await FileStore.open("./opeq-wallet");
const vault = new Vault({ rpcUrl: "https://your-solana-rpc", checkRpcUrl: "https://a-second-provider", network: "mainnet", store });

const { id, words } = await vault.create(password);
const acct = await vault.open(id, password);

await acct.feeKey();
await acct.activate();
await acct.send(to, 1_000_000n);
await acct.execute([instruction]);
await acct.rekey();

acct.close();
await store.close();
```

- `acct.address` is the quantum account. Keep funds there.
- `await acct.feeKey()` returns the fee key's address. It only pays Solana network fees, signs with Ed25519 and is not quantum-safe, so keep only a little SOL on it.
- `activate()` writes the account's key root on chain once. The fee key pays for it.
- `checkRpcUrl` is required on mainnet and must be another provider. Before the wallet ever reuses a key slot after a failure, both RPCs must agree the old transaction can no longer land.
- `execute()` takes web3.js-style instructions (`{ programId, keys, data }`) or `[program, [[key, signer, writable]], data]`. The account signs as the wallet address; no other key may be marked as a signer. Data must be a `Uint8Array`/`Buffer`, a hex string or an array of bytes 0-255; anything else is refused rather than guessed.
- Amounts are whole numbers in base units (lamports, wei) as bigint, integer or digit string.
- `status()` reports how many one-time keys are left. Call `rekey()` before they run out; it moves the account to a new tree.
- `recover(words, password)` brings an existing account into a new store. Then call `useHere()` (see the rule above).

## EVM

```js
const acct = await vault.open(id, password);
const base = await acct.evm(8453, { rpcUrl: "https://your-base-rpc", checkUrl: "https://a-second-base-rpc" });

console.log(base.address, base.feeAddress);
await base.setup();
await base.send(to, 10n ** 16n);
await base.execute([{ to: token, value: 0n, data: "0xa9059cbb..." }]);

acct.close();
```

- Chains: 1 (Ethereum), 8453 (Base), 42161 (Arbitrum), 4663 (Robinhood Chain), 57073 (Ink), 56 (BNB Chain, gas in BNB), 99901 (Elysium, gas in HYPE), 5042 (Arc, gas in USDC).
- `checkUrl` must be a second, independent RPC. Before signing, the SDK checks the account state on both and refuses if they disagree.
- The same words give the same account address on every chain.
- The fee key (`feeAddress`) pays gas. It is an ordinary secp256k1 key, so keep only gas money on it.
- `setup()` deploys the account contract and moves it to a key tree only this device knows. It needs gas on the fee key.

## AI agents and x402

An agent can pay x402 services from an OPEQ account without holding the account's keys. The account gives an ordinary agent key a token allowance with one hash-based signature. The agent then pays with standard x402 `exact` transactions, and the SPL Token program refuses anything above the allowance.

```js
import { AgentKey, payX402 } from "@opeqlabs/sdk";

const agent = await AgentKey.generate();
await acct.allowAgent(agent.address, usdcMint, 5_000_000n);
console.log(await acct.agentAllowance(usdcMint));

const p = await payX402({ rpcUrl, requirements, agent, owner: acct.address, asset: usdcMint, maxAmount: 1_000_000n });
fetch(url, { headers: { "PAYMENT-SIGNATURE": p.header } });

await acct.revokeAgent(usdcMint);
```

- The money stays in the OPEQ account. The agent key holds no SOL and no tokens; the facilitator pays the network fee.
- The most a stolen or quantum-broken agent key can move is the allowance left. Revoke it at any time with one signature.
- Payments use no one-time keys. Only `allowAgent` and `revokeAgent` do.
- A token account has one delegate at a time. A new `allowAgent` replaces the old agent and reports it in `replaced`.
- `asset` and `maxAmount` are required: the agent only pays in that token and never more than `maxAmount` base units per request. A request for another token or another Solana network than your RPC is refused.
- `payX402` checks the allowance, the receiver's token account, the fee payer and the network before it signs. It supports the `exact` scheme on Solana, without splits.
- `AgentKey.fromSecret(hex)` restores an agent key; `secretHex()` exports it. Store it like any hot key.

Tested end to end on devnet against the x402.org facilitator (`node test/e2e_agent_devnet.mjs <keypair>` with `X402_FACILITATOR=https://x402.org/facilitator`).

### On EVM

The account contract has no ERC-1271, so the agent pays from its own address. The account allows it a limit, the agent takes what it needs and pays with EIP-3009.

```js
import { EvmAgentKey, pullForAgent, payX402Evm } from "@opeqlabs/sdk";

const agent = EvmAgentKey.generate();
await base.allowAgent(agent.address, usdc, 5_000_000n);

const p = await payX402Evm({ rpcUrl, chainId: 8453, requirements, agent, asset: usdc, maxAmount: 1_000_000n, payTo: expectedReceiver, pullFrom: base.address });
fetch(url, { headers: { "PAYMENT-SIGNATURE": p.header } });

await base.revokeAgent(agent.address, usdc);
```

- The agent needs a little ETH for `pullForAgent`. Tokens it has taken stay on its address until it pays; that part is not quantum-resistant, and it is never more than the limit.
- `payX402Evm` supports EIP-3009 only (not Permit2) and refuses another chain, another token, paying the agent itself, and anything above `maxAmount`. Pass `payTo` to refuse any other receiver.
- With `pullFrom`, it checks the whole request first and only then pulls what the agent is missing from the OPEQ account. Without it, call `pullForAgent` yourself, after your own checks.
- A payment header you hand to a service can be settled until its `validBefore`. If the service answers with an error, do not pay again for the same request inside that window.

`examples/agent-x402.mjs` runs the whole exchange against a real x402 service: it asks, reads the `402` request, checks everything, pulls only what the agent is missing and pays. Tested on Base Sepolia against DECA Labs' sandbox.

## Bitcoin

Bitcoin cannot check a hash-based signature yet, so this is not post-quantum cryptography. It protects Bitcoin the way today's Bitcoin allows: by keeping public keys off the chain, and by proving ownership early.

```js
import { BitcoinWallet } from "@opeqlabs/sdk";
import { FileStore } from "@opeqlabs/sdk/filestore";

const store = await FileStore.open("./wallet");
const btc = await BitcoinWallet.open(words, { network: "main", store });

const view = await btc.scan();
await btc.preview(to, 25000n);
await btc.send(to, 25000n);
await btc.sendAll(to);
await btc.moveExposed();
await btc.checkPending();
await btc.status(txid);
await btc.tripwire();
await btc.seal();
const { kit } = await btc.recoveryKit();
btc.close();
```

From an open OPEQ account, `await account.bitcoin({ network: "main" })` gives the same wallet object every time. Only one wallet object per store can be open at once; every call runs alone and reads the store first, so two tabs or handlers cannot spend the same coin.

- `scan()` returns the balance, the next receive address, exposed coins, pending spends and every used address.
- `preview()` shows the amount, fee, fee rate and source addresses without signing. `send()` builds a fresh plan; pass `feeRate` (and `maxFee` in sats) to pin what you previewed.
- `checkPending()` reports each pending spend. Coins of a spend nobody has seen are released only after three days, and only when both the network and the miner say they do not know it.
- `tripwire()` returns a `level`: `"none"`, `"unknown"` (the servers could not be reached), `"watch"` (one early coin moved, or only one server reports a move) or `"alarm"` (both servers agree).
- `recoveryKit()` returns `{ kit, skipped }` with every stored seal.

- Same 24 words as the Solana and EVM account, standard BIP39 seed, fully hardened `m/84'/coin'/0'/{0,1}'/i'` paths. Bitcoin Core opens the same wallet with the descriptor `wpkh(xprv/84h/0h/0h/0h/*h)`.
- Only `bc1q` addresses. Every address receives once, a spend empties every coin on the addresses it touches, change goes to a fresh address, sending to the wallet's own address is refused.
- Coin amounts are checked against the funding transaction before anything is signed. Coin lists come from two Esplora servers (mempool.space and blockstream.info by default; pass `servers` with two to four of your own, different providers). Addresses the servers disagree about are not spent from.
- On mainnet `send` hands the transaction privately to a miner (MARA Slipstream), so the public key does not sit in the public mempool. This trusts that pool and can take a few hours. Pass `private: false` to broadcast publicly; there is no silent fallback.
- The fee rate is the higher of the two servers' estimates, capped at 500 sat/vB. A fee above 5% of the amount is refused unless you pass a higher `maxFeePercent`.
- A spend is saved in the store before it leaves, together with the addresses whose keys it reveals, so a crash or restart never reuses them. If the miner refuses a private send its coins are released; if the answer is lost, the error carries the `txid` and the coins stay reserved.
- A spend that would leave other coins behind a revealed key (an unconfirmed payment to the same address, say) is refused unless you pass `leaveIncoming: true`.

**Quantum tripwire.** `tripwire()` checks three Bitcoin keys that nobody holds and eleven of Satoshi's untouched 2009 coins. `tripwireAddresses()` lists them; `python3 verify_tripwire.py` in the repository shows that nobody can hold the keys. If a canary or two of those coins move, `level` is `"alarm"`: send privately only, and move exposed coins.

**Ownership seals.** `seal()` makes a PACT/v1 proof (Paradigm, May 2026) for each funded, receiving or pending change address: a BIP-322 signature over a four-line message, committed as `SHA256("PACT/v1 commitment" || salt || SHA256(signature))` and timestamped through OpenTimestamps. About an hour later the next `seal()` collects the Bitcoin block and checks it against the block's merkle root on both coin servers. If Bitcoin ever has to freeze coins a quantum computer could take, a seal made today shows the address was yours before that. Whether such a rule comes is up to Bitcoin. Everything rebuilds from the words; `recoveryKit()` leaves the signatures out (they show public keys) unless you pass `includeSignatures: true`.

**Verify a seal without the wallet.**

```js
import { verifyKit, verifySeal } from "@opeqlabs/sdk";
const result = await verifyKit(kit);
```

The result is `{ valid, network, seals }`, with `valid`, `address`, `signature`, `block` and `problems` for each seal.

It checks the address and scriptPubKey, the exact PACT message, the BIP-322 transaction shape, the ECDSA signature (strict DER, low S), the commitment, and that the timestamp reaches, through at least one hash, the merkle root of a real Bitcoin block whose header two servers return. Pass `blockRoot(height)` to use your own node.

A seal is `valid` only with its signature: `ownership: "proven"` and `timestamped: true`. A kit saved without signatures shows `commitmentTimestamped: true` at most, because nothing in it ties the timestamp to the address; rebuild it from the words with `includeSignatures: true` when you need to prove ownership. A kit may hold at most 500 seals and 600 different blocks.

## Bitcoin quantum vault

The vault locks bitcoin behind hash puzzles instead of a key, on Bitcoin as it runs today. The design is Espresso Systems' PQSB SegWit with pins: a P2WSH script that accepts a spend only when the transaction's own signature hashes land in narrow windows, so moving the coins takes a hash search that Shor's algorithm gives no shortcut for. Every withdrawal is solved before the coins go in and sealed under the words, so taking a part out later needs no solving and no server. It is the vault of the OPEQ wallet: a backup of a Standard or Strong vault made here loads in the wallet and the other way round. Maximum vaults stay in the wallet.

```js
import { BitcoinWallet, webgpuSolver, cpuSolver } from "@opeqlabs/sdk/bitcoin";

const btc = await BitcoinWallet.open(words, { network: "main", store });
await btc.scan();

const vault = await btc.prepareVault({ amount: 1000000n, parts: 4, level: "standard" });
await btc.solveVault(vault.id, { solver: await webgpuSolver(), onProgress: (p) => console.log(p) });
const backup = await btc.exportVault(vault.id);
await btc.lockVault(vault.id);

await btc.takeOut(vault.id, 0);
await btc.checkVault(vault.id);
```

- `prepareVault({ amount, parts, level, feeRate, withdrawFeeRate, maxFeePercent })` holds coins aside and fixes every amount, destination and fee. `level` is `"standard"` (88-bit) or `"strong"` (96-bit); `"test"` and `"unit"` work on signet only and protect nothing. Up to 10 parts; each comes back to a fresh address of this wallet. Lock and withdrawal fees above 5% of the amount are refused unless you pass a higher `maxFeePercent`.
- `solveVault(id, { solver, onProgress, signal })` solves every part, checks it against Bitcoin's script rules and seals it. Pass an `AbortSignal` to pause; calling it again resumes. A Standard part needs about 2^39.8 tries (vaults made before 0.5.0 needed about 2^42.6): well under an hour on a laptop graphics card with `webgpuSolver()` in a browser that has WebGPU. `cpuSolver()` runs in plain JavaScript at a few thousand tries a second, which is only enough for the `unit` level. A solver is any object with `load(vault, template, amount)` and `solve({ startNonce, shouldStop, onProgress })`, so you can bring your own GPU code.
- `lockVault(id)` signs and broadcasts the exact funding transaction the parts were solved for. Nothing moves before it.
- `takeOut(id, part)` broadcasts that part's ready withdrawal. `checkVault(id)` marks parts mined once both coin servers confirm them; `resendPart(id, part)` sends a dropped withdrawal again, unchanged.
- `exportVault(id)` returns the backup file's text: the record signed by a key from the words and the withdrawals encrypted under them. `importVault(text)` checks the signature, every destination, the sealed kit and every withdrawal before adding the vault, and reads from the chain whether it is locked. A backup made with other words is refused.
- `findVaults()` finds vault parts made with these words on any device, from the chain alone, and adds them for `solveVault()` to solve again to fresh addresses.
- `vaults()` lists every vault with its parts; `cancelVault(id)` drops one that is not locked and frees its coins.
- Coins held for a vault are never used by `send()`, and the vault's destination addresses are never handed out as receive addresses.

Each part's withdrawal fee is fixed at setup. If it is too low when you take the part out, add a child transaction from the part's destination address. The sealed withdrawals are kept for a day after the last part is mined, so a dropped one can still be sent again.

## Verify without trusting anyone

```js
import { verifySolanaInstruction, verifyEvmExecute } from "@opeqlabs/sdk";

verifySolanaInstruction(data, accountKeys, { pubSeed, root, aid, epoch });
verifyEvmExecute(calldata, { chainId, account, epoch, pubSeed, root });
```

Both return the one-time key index, or `null` if the signature does not match or the input is malformed. They make no network calls. `verifyEvmExecute` only accepts calldata in the exact form the account contract decodes. `verifyWots` checks every length (16-byte digest, full signature and path, leaf inside the tree) before verifying. `examples/verify.mjs` checks a landed Solana transaction against the account's key root on chain.

## Speed

Building a key tree takes about 2 seconds on Solana and about 10 seconds on EVM in Node on a laptop. Signing takes under a second. EVM `setup()` builds three trees, so it takes about a minute. In a browser, pass `new Vault({ compute })` with a `run(op, args)` that hands the job to a Web Worker running `OPS` from `@opeqlabs/sdk/compute`, so the page does not freeze.

## RPC

Bring your own, two per network from different providers, over https. `rpc.opeq.io` only serves the OPEQ apps.

## Known limits

- Bitcoin spends that have not landed are kept in the store. A second copy of the wallet (the OPEQ app, another store) does not see them, so it could try to spend the same coins again; the network keeps only one, but the fee may change. Use one place at a time for Bitcoin spends.
- Because a spend empties every coin on an address, a stranger can make an address costly to spend by sending it many tiny coins; the fee check then refuses it. More than 500 coins on one address make it unreadable for the coin servers. Move such coins by hand with Bitcoin Core.
- One lying coin server can report extra activity: an address marked exposed (moving it costs a fee) or used addresses that are not. It cannot move coins or change amounts.
- Bitcoin private keys live in JavaScript numbers that cannot be wiped; `close()` drops them and wipes what can be wiped.

- Next to each wallet record `FileStore` keeps a `.hwm` file with the highest key counter it saved. A record that is older than that mark (restored from a backup, say) is refused, because signing from it could use a one-time key twice. Recover from the 24 words in a fresh folder instead. Back up the 24 words, not the folder.
- The wallet folder lock is tied to the machine, the boot and the process namespace. A lock left by another machine or container is never taken over automatically; delete it by hand only when you are sure nothing else uses the folder.
- On EVM, a takeover (`useHere()`) takes its one-time key, deadline and new key from the words and a fixed half-hour window, so two devices taking over in the same window sign the identical message and nothing leaks. Still, take over from one device at a time and never restore a store from a backup.

## Tests

```
python3 build_sdk.py
node sdk/test/run.mjs
node sdk/test/e2e_anvil.mjs
node sdk/test/e2e_devnet.mjs <funded devnet keypair json>
node sdk/test/attack.mjs
node sdk/test/attack020.mjs
node sdk/test/attack021.mjs
node sdk/test/bitcoin.mjs
node sdk/test/vault.mjs
X402_FACILITATOR=https://x402.org/facilitator node sdk/test/e2e_agent_devnet.mjs <funded devnet keypair json>
```

- `run.mjs` checks the JS code against vectors from the Python reference implementation (`sdk/test/gen_vectors.py`): words, key trees, addresses, signatures and the exact signed message. Every result must be byte-identical.
- `e2e_anvil.mjs` runs a full EVM account on a local chain: setup, sends, offline verification, and a takeover from a second device.
- `e2e_devnet.mjs` does the same on Solana devnet: activate, send, verify, rekey.
- `attack020.mjs` covers hostile inputs for 0.2.0: a lying RPC blockhash, payment requests that must be refused before any funds move, receiver and signing-domain checks, hostile execute calldata, short passwords, and secrets in logs.
- `attack021.mjs` covers 0.2.1: a wallet record restored from an older copy is refused, because `FileStore` keeps a key counter mark next to each record.
- `bitcoin.mjs` runs the Bitcoin wallet against a fake coin server and fake calendars: sends, pending spends shared through the store, exposed coins, seals from stamp to block, recovery kits and a verifier that refuses tampered seals.
- `vault.mjs` runs the quantum vault end to end against a fake chain that checks every spend with Bitcoin's script rules: set up, solve on the CPU, back up, lock, take out, mined status, loading the backup on a second device, finding a vault from the words alone, pausing and cancelling, and refused tampered or foreign backups.
- `attack.mjs` runs the attacks from the security review: lock races between processes, symlink and permission tricks on the wallet folder, signature forgeries against the verifiers, malformed amounts and data, shared fee keys, and packing a stray wallet file.

## License

Apache-2.0
