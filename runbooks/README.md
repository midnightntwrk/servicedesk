# Runbooks

Reusable diagnosis-and-fix guides for recurring Midnight ecosystem issues — written to
be picked up by a human or an AI agent mid-incident. Each runbook is self-contained:
symptom, root cause, key identifiers, a runnable diagnostic (prefer no-API-key where
possible), remediation options, and links to source/specs/tracking issues.

**Agents:** read [AGENTS.md](AGENTS.md) first — separate guidance for agents resolving an
issue on behalf of a user vs. MNF/STL accounts triaging and authoring runbooks.

## Index

| Runbook | Covers |
|---|---|
| [cNIGHT→DUST duplicate registrations](cnight-dust-duplicate-registration-runbook/cnight-dust-duplicate-registration-runbook.md) | "DUST stopped generating" / balance 0 caused by 2+ live registration UTXOs for one Cardano stake key (DApp filter bug). |
| [WalletFacade balance/finalization hang](wallet-dust-balancing-hang-runbook/wallet-dust-balancing-hang-runbook.md) | Balance/finalize never returns — CPU-bound, unbounded RSS growth — from a non-terminating DUST fee-balancing loop, triggered by minting a new custom shielded token. |
| [Moving to Blockfrost, beyond the docs migration guide](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md) | A preprod or mainnet app has moved to Blockfrost and the fix in the docs migration guide was not enough: a wallet restored from saved state or a preseed bundle will not sync ("values inserted non-linearly into dust generation tree"), or a funding step times out ("Wallet sync timeout after 90000ms"). Telling where saved state came from, re-cutting bundles, replacing the testkit funding wait, confirming the move, and when to stop. Routes endpoint, token and 403 errors to the docs. |
| [Contract too large to deploy in one block](contract-batched-deploy-runbook/contract-batched-deploy-runbook.md) | A contract with many exported circuits fails to deploy with exceeded block limit in transaction fee computation, or 1010 Transaction would exhaust the block limits, and has to go in batches |
| [Toolchain and package version mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) | A contract compiles, then fails on import, while midnight-js builds the deploy, or at the proof server, because the compiler, runtime, midnight-js, wallet SDK or proof server isn't the set the network runs, or the contract and midnight-js load different on-chain runtime copies. |
| [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) | A deploy or contract call fails while it's being proved: the error names the proof server (connection refused, a 400, 404, 429 or 500 from it, a timeout) or only says `Wallet.Proving: Failed to prove transaction`, or the proof-server container exits, never listens, or is killed. |
| [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) | Submission fails with `1010: Invalid Transaction: Custom error: N`, or with only `Transaction submission error`, `submitTx rejected the transaction` or `Transaction is invalid and was rejected by the node`, and the code has to be found and decoded for the node version that rejected it. |
| [Contract circuits that move NIGHT fail on Mainnet](contract-native-night-mainnet-runbook/contract-native-night-mainnet-runbook.md) | A contract call that takes NIGHT from the caller or pays NIGHT out of the contract works on Preview, Preprod or a local network and fails on Mainnet with Wallet.InsufficientFunds or Custom error: 194, because Mainnet wallets funded through cNIGHT have DUST but no NIGHT on Midnight. |
| [Compact contract won't compile (AI-written or copied code)](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) | `compact compile` rejects a contract an agent wrote or copied: invented or old names (`unbound identifier`, `apparent use of an old … name`), methods a ledger type doesn't have, missing `disclose()`, syntax from other languages, a pragma for another compiler, the contract-type rules of 0.36, or the constructor rule of 0.37. |
| [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) | A DApp's TypeScript came from an AI assistant, or a tutorial or template written with one, and fails at npm install, tsc or import before it does anything on chain: versions that don't exist, the old @midnight-ntwrk scope for Midnight.js, names that moved or never existed. |
| [Wallet sync on Preprod takes hours, starts over on every restart, or never settles](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) | A wallet SDK 2.x wallet on Preprod spends hours or days on its first DUST sync, pays for it again after every restart, stops moving, or reports itself synced while the facade stays `Crossing` and can't build a transaction. |
| [Self-hosted node or indexer stops on a block the chain accepted](node-indexer-sync-halt-runbook/node-indexer-sync-halt-runbook.md) | A self-hosted indexer, or a node syncing from genesis, exits with `Intent TTL has expired` or `dust is outside of its validity window` and stops at the same block after every restart. Checker that finds the block, names the pattern and lists the releases that check both times. |
| [Wallet sync stuck after the indexer changed](wallet-sync-cursor-indexer-mismatch-runbook/wallet-sync-cursor-indexer-mismatch-runbook.md) | Restored or saved wallet state fails its first sync update forever ("values inserted non-linearly into … tree", "received an event with a timestamp prior to the time already synced to"). The saved cursor is an indexer database id, so it breaks after a provider switch, a re-sync of the same endpoint, or blue/green. Not fixed by a ledger upgrade. |
| [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) | compact compile gets to `Compiling N circuits:` and stops with `Exception: zkir returned a non-zero exit status N`, or sits on that line: zkir, the key generator, was stopped by a CPU without ADX, too little memory, a parameter download that failed or a damaged cached file, a known panic, or a broken install. |
| [Test funds don't arrive from the faucet](wallet-test-funds-runbook/wallet-test-funds-runbook.md) | A Preview or Preprod faucet request hangs, errors or never arrives, or tNIGHT arrived but there is no DUST. A read-only script shows which, and where to go next. |
| [DUST doesn't arrive after registering cNIGHT](cnight-dust-after-registration-runbook/cnight-dust-after-registration-runbook.md) | cNIGHT was registered for DUST in the cNgD DApp and no DUST has arrived, the DApp stays on "Registration Syncing" or says "NO REGISTRATION FOUND", or the DApp, the wallet and the indexer show different DUST figures. A read-only script reads the registration on Cardano and on Midnight and names the state: still inside the wait, removed, duplicated, generating for another DUST address, no cNIGHT on the key, or generating, with a DApp figure that counts only part of the NIGHT. |
| [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) | npm or yarn fails before any Midnight code runs: no package.json, a missing script, Windows paths under WSL, a Node engine warning, EACCES on a global install, or a project made from an archived repo or create-mn-app. |
| [Proving in the browser with WasmProver fails or never finishes](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) | A browser app proves its own transactions with WasmProver from @midnightntwrk/wallet-sdk-prover-client, and proving fails, often behind the app's own error code such as PROOF_GENERATION_ERROR, or never finishes: the default key host blocks cross-origin reads, the page is not a secure context, the key folder serves the wrong files, the key provider is for the wrong ledger, or the proof worker drops its first message. |
| [Upgrading a deployed contract in place: new circuits, changed circuits, and the maintenance key](contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md) | A team wants to add, change or remove a circuit on a deployed contract without redeploying, or the new build fails against the deployed contract (Not registered on the deployed state, Deployed verifier key differs from the local one, already defined, index out of bounds), or the maintenance key stopped working. |
| [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) | A circuit that calls another contract fails locally, before submission, saying the call could not be bound to an implementation, that re-entrancy or a callee witness is not supported, or that no ZK artifact bundle matches the callee, or a contract that uses a contract type won't compile. |

## Error-string lookup

Triage shortcut: search the issue body or logs for these exact strings (a grep is enough). Symptoms overlap, so confirm the runbook's root cause before acting.

| Error text (exact substring) | Runbook |
|---|---|
| `values inserted non-linearly into dust generation tree` | [Cursor mismatch](wallet-sync-cursor-indexer-mismatch-runbook/wallet-sync-cursor-indexer-mismatch-runbook.md) (and [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md) if the app just switched) |
| `values inserted non-linearly into dust commitment tree` | [Cursor mismatch](wallet-sync-cursor-indexer-mismatch-runbook/wallet-sync-cursor-indexer-mismatch-runbook.md) |
| `values inserted non-linearly into zswap commitment tree` | [Cursor mismatch](wallet-sync-cursor-indexer-mismatch-runbook/wallet-sync-cursor-indexer-mismatch-runbook.md) |
| `received an event with a timestamp prior to the time already synced to` | [Cursor mismatch](wallet-sync-cursor-indexer-mismatch-runbook/wallet-sync-cursor-indexer-mismatch-runbook.md) |
| `ENDPOINT_DECOMMISSIONED` (HTTP 410 from `indexer.preprod.midnight.network` or `indexer.mainnet.midnight.network`) | [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md) |
| `Missing project token. Please include project_id in your request.` / `Invalid project token.` | [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md) |
| `Wallet sync timeout after 90000ms` with `unshielded=false` | [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md) |
| `TypeError: Invalid URL` at wallet build (placeholder `nodeWS`) | [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md) |
| `exceeded block limit in transaction fee computation` | [Batched deploy](contract-batched-deploy-runbook/contract-batched-deploy-runbook.md) |
| `Transaction would exhaust the block limits` (RPC 1010) | [Batched deploy](contract-batched-deploy-runbook/contract-batched-deploy-runbook.md) |
| `Not registered on the deployed state` | [Batched deploy](contract-batched-deploy-runbook/contract-batched-deploy-runbook.md) (and [Upgrade in place](contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md)) |
| `is undefined for contract` | [Batched deploy](contract-batched-deploy-runbook/contract-batched-deploy-runbook.md) |
| `expected header tag 'midnight:verifier-key[v6]:', got 'midnight:verifier-key[v7]:'` | [Batched deploy](contract-batched-deploy-runbook/contract-batched-deploy-runbook.md) |
| `1010: Invalid Transaction: Custom error:` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `Invalid Transaction` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `Transaction submission error` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `Transaction submission failed` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `submitTx rejected the transaction` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `Transaction is invalid and was rejected by the node` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `Rejected transaction` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `Rejecting transaction` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `guaranteed execution would fail` | [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) |
| `index_blocks_task failed: apply transactions` with `Intent TTL has expired` or `dust is outside of its validity window` (a self-hosted indexer exits at the same block on every restart) | [Sync halt](node-indexer-sync-halt-runbook/node-indexer-sync-halt-runbook.md) |
| `Aborting the rest of the block execution` after `Intent TTL has expired` (a node syncing from genesis stops importing) | [Sync halt](node-indexer-sync-halt-runbook/node-indexer-sync-halt-runbook.md) (a DApp's own transaction rejected with `Custom error: 182`: [Node rejection codes](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md)) |
| `chain-indexer exited with ERROR` (after `Intent TTL has expired` or `dust is outside of its validity window`) | [Sync halt](node-indexer-sync-halt-runbook/node-indexer-sync-halt-runbook.md) |
| `cannot apply regular transaction` with `malformed transaction` (an indexer replaying the chain) | [Sync halt](node-indexer-sync-halt-runbook/node-indexer-sync-halt-runbook.md) |
| `Insufficient Funds: could not balance dust` (capital F: short of DUST for the fee, not NIGHT) | [cNIGHT→DUST duplicates](cnight-dust-duplicate-registration-runbook/cnight-dust-duplicate-registration-runbook.md) if DUST stopped generating; otherwise wait for DUST to generate |
| `Version mismatch: compiled code expects` | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `Failed to configure constructor context with coin public key` | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `expected instance of ContractMaintenanceAuthority` | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `does not provide an export named 'Clock'` | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `EraMismatchError` (`ledger8-deploy-on-ledger9-network`, `ledger8-maintenance-on-ledger9-network`, `ledger9-artifact-on-ledger8-network`, `unknown-artifact-runtime-version`, `ledger8-artifacts-in-ledger9-container`) | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `no ZK artifact manifest (compiler/contract-manifest.json) was found` | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `Usage: compactc.bin <flag> ...` (only the usage line, from a removed flag such as `--feature-zkir-v3`) | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `Deployed verifier key differs from the local one` (`findDeployedContract` after a recompile) | [Toolchain mismatch](toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) |
| `No matching version found for @midnight-ntwrk/midnight-js-` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `Cannot find module '@midnight-ntwrk/midnight-js-` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `midnight-js-network-id` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `has no exported member 'setNetworkId'` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `Package subpath './ledger' is not defined` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `Property 'config' is missing in type` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `Property 'supportedEras' is missing` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `Property 'data' does not exist on type 'ContractStateAndParametersRead'` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `not assignable to parameter of type 'UnshieldedSecretKey'` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `has no exported member 'UnboundTransaction'` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `has no exported member named` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `No matching version found for` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `registry.npmjs.org` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `npm.pkg.github.com` | [AI-written SDK code won't install, compile or load](sdk-ai-generated-code-errors-runbook/sdk-ai-generated-code-errors-runbook.md) |
| `unbound identifier` (from `compact compile`) | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `apparent use of an old standard-library / ledger operator name` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `undefined for ledger field type` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `potential witness-value disclosure must be declared but is not` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `no compatible function named` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `language version` … `mismatch` (0.23.0, 0.26.0, 0.27.0, 0.28.0 or 0.29.0, from `compact compile`) | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `has no field named` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `(which is reserved for future use)` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `cross-contract calls are not yet supported` / `contract-info.json; try (re)compiling` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `another binding found for` … `in the same scope` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `a contract type cannot declare circuit` … `pure` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `contract implements failure` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `cannot cast from type contract` / `expected structure type, received contract` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `constructor cannot call` / `constructor cannot emit` | [Compact compile errors](compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) |
| `zkir returned a non-zero exit status` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `Hash mismatch in data stored at` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `compiler toolchain was terminated by a signal` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `ZKIR not found; skipping final circuit compilation` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `to an AssignedBounded less than 2^` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `ZkStdLibArch must enable jubjub` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `exec: zkir-v3: not found` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `Unsupported test_eq: JubjubScalar` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `cannot convert JubjubPoint to` | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) |
| `Failed to fetch data from` … `bls_midnight_2p` (from `compact compile`) | [Compact compile fails at the proving keys](compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) (from a proof server: [Proof server](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md)) |
| `Replicate Registrations Detected` | [cNIGHT→DUST duplicates](cnight-dust-duplicate-registration-runbook/cnight-dust-duplicate-registration-runbook.md) |
| `Registration Syncing` (cNgD DApp) | [DUST after registering cNIGHT](cnight-dust-after-registration-runbook/cnight-dust-after-registration-runbook.md) |
| `NO REGISTRATION FOUND` (cNgD DApp, for a wallet that registered) | [DUST after registering cNIGHT](cnight-dust-after-registration-runbook/cnight-dust-after-registration-runbook.md) |
| `No cNIGHT tokens found in wallet` (cNgD DApp) | [DUST after registering cNIGHT](cnight-dust-after-registration-runbook/cnight-dust-after-registration-runbook.md) |
| `"registered": false` (indexer `dustGenerationStatus`) | [DUST after registering cNIGHT](cnight-dust-after-registration-runbook/cnight-dust-after-registration-runbook.md) |
| No error: `balanceUnboundTransaction` / `balanceTransaction` never returns, CPU-bound, RSS climbing | [Balancing hang](wallet-dust-balancing-hang-runbook/wallet-dust-balancing-hang-runbook.md) |
| `Waiting to receive tokens...`, or testkit's `Wallet sync timeout after` …, for an hour or more on Preprod | [Preprod wallet sync](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) (with `unshielded=false`: [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md)) |
| `Wallet synced state emission (synced=false)` with `dust=false`, for an hour on Preprod | [Preprod wallet sync](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) (with `unshielded=false` and `Wallet sync timeout after 90000ms`: [Blockfrost](indexer-blockfrost-migration-runbook/indexer-blockfrost-migration-runbook.md)) |
| `Wallet.Sync: [object ErrorEvent]` / `Wallet.Sync: [object Object]`, a few, while the sync keeps moving (harmless) | [Preprod wallet sync](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) |
| `skipLedgerV8DustHistory` set and DUST still replays from the start, or `Could not read the dust event at` | [Preprod wallet sync](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) |
| `"_tag":"Crossing"` in the facade's `protocol` after all three wallets report synced | [Preprod wallet sync](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) |
| `1000:: Normal Closure` from `subscribeRuntimeVersion()` while a wallet syncs (harmless) | [Preprod wallet sync](wallet-preprod-sync-runbook/wallet-preprod-sync-runbook.md) (at submission, with no code: [Node rejection codes](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md)) |
| `Provided address is invalid` (faucet) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Your transaction is being submitted.` (faucet page that never finishes) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `You can't resubmit right now, next attempt is allowed at` (faucet) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Failed to prove transaction` on a faucet page | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Insufficient funds to move` (faucet) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Services are currently unavailable. Please try again later.` (faucet) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Transaction submission error` on a faucet page | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Could not find Task with id` (faucet request status) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Token request failed due to timeout` (faucet) | [Test funds](wallet-test-funds-runbook/wallet-test-funds-runbook.md) |
| `Could not read package.json` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `Missing script:` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `UNC paths are not supported` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `Defaulting to Windows directory` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `EPERM: operation not permitted` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `EBADENGINE` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `EBADDEVENGINES` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `EACCES: permission denied` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `command not found: yarn` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `yarn: command not found` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `However the current global version of Yarn is` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `Command 'nvm' not found` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `failed to resolve` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `EJSONPARSE` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `ENOSPC: no space left on device` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `This repository is archived and no longer maintained` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `DEPRECATED — migrate to Kapa + Midnight Expert` | [npm, yarn or Node fail while setting up a Midnight project](toolchain-project-setup-runbook/toolchain-project-setup-runbook.md) |
| `Failed Proof Server response` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Proof Server request failed` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `proveTx rejected the transaction` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Wallet.Proving: Failed to prove transaction` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Failed to connect to Proof Server` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `the Proof Server did not answer within` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Failed to prove: Job Queue full` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Failed to prove: internal error` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `connect ECONNREFUSED` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `couldn't find built-in key` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Unsupported ZKIR version` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Unsupported ZKIR tag` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Giving up.` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `bash: --: invalid option` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `bash: -c: option requires an argument` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `Invalid protocol scheme` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `UND_ERR_INVALID_ARG: invalid content-length header` | [Proof server and proving failures](proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md) |
| `balanceTx rejected the transaction` (midnight-js 5): read its cause. `Wallet.InsufficientFunds: Insufficient funds` there, on Mainnet, from a circuit that takes NIGHT | [Contract circuits that move NIGHT fail on Mainnet](contract-native-night-mainnet-runbook/contract-native-night-mainnet-runbook.md) |
| `submitTx rejected the transaction` (midnight-js 5): read its causes for `Custom error: N`. 194 from a circuit that sends NIGHT on Mainnet; any other code, [Node rejection codes](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) | [Contract circuits that move NIGHT fail on Mainnet](contract-native-night-mainnet-runbook/contract-native-night-mainnet-runbook.md) |
| `Wallet.InsufficientFunds: Insufficient funds` on Mainnet, from a circuit that takes NIGHT (`receiveUnshielded(nativeToken(), …)`) | [Contract circuits that move NIGHT fail on Mainnet](contract-native-night-mainnet-runbook/contract-native-night-mainnet-runbook.md) |
| `Custom error: 194` (`BalanceCheckOutOfBounds`) on Mainnet, from a circuit that sends NIGHT (`sendUnshielded(nativeToken(), …)`); from any other circuit, [Node rejection codes](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md) | [Contract circuits that move NIGHT fail on Mainnet](contract-native-night-mainnet-runbook/contract-native-night-mainnet-runbook.md) |
| `ClientError: Failed to prove transaction` from WasmProver in a browser page (not `Wallet.Proving`) | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource` for `srs.midnight.network` | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `KeyMaterialTransferError: Could not fetch https://srs.midnight.network/` | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `but the ledger release declares` (`KeyMaterialIntegrityError`) | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `Cannot read properties of undefined (reading 'digest')` while proving in a browser | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `prove action timed out` | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `Failed to construct 'Worker'` while proving in a browser | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `PROOF_GENERATION_ERROR` from an app's own wrapper around browser proving | [Proving in the browser with WasmProver](wallet-browser-wasm-prover-runbook/wallet-browser-wasm-prover-runbook.md) |
| `Deployed verifier key differs from the local one` | [Upgrading a deployed contract in place: new circuits, changed circuits, and the maintenance key](contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md) |
| `is already defined for contract at address` | [Upgrading a deployed contract in place: new circuits, changed circuits, and the maintenance key](contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md) |
| `index out of bounds in idx` | [Upgrading a deployed contract in place: new circuits, changed circuits, and the maintenance key](contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md) |
| `Custom error: 135` on `insertVerifierKey`, `removeVerifierKey` or `replaceAuthority` | [Upgrading a deployed contract in place: new circuits, changed circuits, and the maintenance key](contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md) (and [Node rejects a transaction (1010, Custom error: N)](node-1010-custom-error-runbook/node-1010-custom-error-runbook.md)) |
| `could not be bound to an implementation` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `the module provider has no binding for this address` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `the circuit context carries no module provider` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `the resolved module does not implement the contract type` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `is not among the module's provable circuits` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `in the resolved module but` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `the deployed contract has no operation for this circuit, or its operation carries no verifier key` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `loading the resolved module rejected` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `Contract re-entrancy detected` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `calls to witnesses in non-root contracts are not yet supported` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `No ZK artifact bundle matches the deployed verifier key` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `a contract type cannot declare circuit` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `contract implements failure` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |
| `contract call contract reference might disclose the witness value` | [A cross-contract call fails before it is submitted](contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md) |

## Conventions for adding a runbook

- **One directory per runbook.** Each runbook gets its own second-level directory,
  `<area>-<short-topic>-runbook/`, holding the runbook file and every supporting asset —
  so all material for an issue stays self-contained. The runbook file inside it keeps the
  same name: `<area>-<short-topic>-runbook/<area>-<short-topic>-runbook.md` (kebab-case).
- **Structure:** front matter, then Symptom (with a "Not this runbook" list) → Root cause → Before you start → Diagnose → Remediation → Confirm fixed → Stop and escalate → Key identifiers → Reference material. Start from the [template](authoring/runbook-template.md). Its comments explain each part.
- **One file, under 2,000 words.** The runbook holds what a reader acts on mid-incident. The investigation behind it (reproductions, measurements, corrections, retired advice) stays in the pull request and git history, not in a file beside it.
- **Store few facts, and point each at its source of truth.** If the docs or a repo already hold a fact, link them and repeat nothing. Key identifiers lists every fact the runbook relies on, each with a public source and the exact text that must be in it. Front matter carries `last_reviewed` and the `review_when` events no row can see.
- **Check before review:** `node runbooks/authoring/check-runbook.mjs runbooks/<name>-runbook` checks the structure and tests every Key identifiers row against its source. The `runbook-facts` workflow runs the facts daily and opens an issue when a source stops matching. Runbooks written before this format do not pass yet. Convert one when it is next updated.
- **Verify before asserting.** Midnight moves fast; treat code line references and
  version-specific claims as point-in-time. Note the compile date and re-verify against
  current source. Prefer verified source/on-chain evidence over recalled knowledge.
- **Never take user keys or seed phrases.** Remediations that require signing must be run
  by the affected user locally; provide the script, not a request for their secrets.
- **Add a row to the Index above** when you add a runbook (link to the file inside its
  directory), and add its exact error strings to the **Error-string lookup**. The check fails when either is missing.
- **Companion scripts** live in a `scripts/` subdirectory of the runbook's own directory
  and are linked from the runbook that uses them. A script meant to run inside another repo
  must say where it goes and keep any relative imports valid for that location.
