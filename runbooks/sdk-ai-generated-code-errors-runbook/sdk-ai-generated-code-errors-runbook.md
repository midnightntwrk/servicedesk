---
title: "AI-written SDK code won't install, compile or load"
when_to_use: "A DApp's TypeScript came from an AI assistant, or a tutorial or template written with one, and fails at npm install, tsc or import before it does anything on chain: versions that don't exist, the old @midnight-ntwrk scope for Midnight.js, names that moved or never existed."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-10-11"
last_reviewed: "2026-12-14"
error_strings:
  - "No matching version found for @midnight-ntwrk/midnight-js-"
  - "Cannot find module '@midnight-ntwrk/midnight-js-"
  - "midnight-js-network-id"
  - "has no exported member 'setNetworkId'"
  - "Package subpath './ledger' is not defined"
  - "Property 'config' is missing in type"
  - "Property 'supportedEras' is missing"
  - "Property 'data' does not exist on type 'ContractStateAndParametersRead'"
  - "not assignable to parameter of type 'UnshieldedSecretKey'"
  - "has no exported member 'UnboundTransaction'"
  - "has no exported member named"
  - "No matching version found for"
  - "registry.npmjs.org"
  - "npm.pkg.github.com"
review_when:
  - "A new Midnight.js major, wallet SDK major or Compact toolchain reaches the support matrix: rebuild sdk-index.json with gen-sdk-index.mjs against the new set, rerun the corpus, and update Root cause 2."
  - "The DApp connector changes its API or its typings: re-check Root cause 5."
---

# Runbook: AI-written SDK code that won't install, compile or load

AI assistants learned the Midnight SDK mostly from older generations, so the code they write pins versions that don't exist, uses the old `@midnight-ntwrk` scope for Midnight.js, and imports names that moved or never existed. Run one read-only script to find every such line, then replace each with the form the [support matrix](https://docs.midnight.network/relnotes/support-matrix) set has.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**, **inferred** or **not tested** has none, so trust it less.

## Symptom

| If you see | Go to |
|---|---|
| `npm error notarget No matching version found for @midnight-ntwrk/midnight-js-contracts@6.0.0` (or `testkit-js@6.0.0`) | Diagnose 1 (Root cause 2) |
| `npm error 404 Not Found - GET https://registry.npmjs.org/…`, or `No matching version found` for any other Midnight package | Diagnose 1 (Root cause 1) |
| `… npm.pkg.github.com …: Invalid authentication` | Remediation 3 (Root cause 4) |
| `TS2307: Cannot find module '@midnight-ntwrk/midnight-js-…'`, or `@midnight-ntwrk/midnight-js-network-id` | Diagnose 1 (Root cause 2) |
| `Cannot find module '@midnightntwrk/midnight-js-protocol/ledger'`, or Node's `Package subpath './ledger' is not defined by "exports"` | Diagnose 1 (Root cause 2) |
| `has no exported member 'setNetworkId'`, `has no exported member 'UnboundTransaction'`, or `has no exported member named '…'. Did you mean …?` | Diagnose 1 (Root cause 3) |
| `Property 'config' is missing in type …`, `Property 'supportedEras' is missing …` | Diagnose 1 (Root cause 3) |
| `Property 'data' does not exist on type 'ContractStateAndParametersRead'`, or `… on type 'Promise<CircuitResults<…>>'` | Diagnose 1 (Root cause 3) |
| `… not assignable to parameter of type 'UnshieldedSecretKey'` | Diagnose 1 (Root cause 3) |
| The install succeeds and the errors come later, or there's no error text at all | Diagnose 1 |

A single missing package usually brings a crowd of `TS2339: Property '…' does not exist on type 'unknown'` after it. Fix the first error in the file, not the last.

### Not this runbook

- **`Version mismatch: compiled code expects …, runtime is …` with versions that all exist.** The toolchain set, not AI drift. See the [toolchain runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md).
- **`compact compile` rejects the contract** (`unbound identifier`, `apparent use of an old … name`). See [Compact compile errors](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md).
- **The code installs, compiles and loads, and fails on chain** (a `1010` rejection, a wallet that won't sync). Not this runbook: see the [runbook index](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/README.md).

## Root cause

1. **Packages and versions that were never published.** npm catches these at install: the compiler as an npm package, invented subpackages, versions between real ones.
2. **An older generation.** Midnight.js 6 and testkit-js 6 are published only under `@midnightntwrk/`; the `@midnight-ntwrk/midnight-js-*` names stop at 5.0.1, so a 6.0.0 pin in the old scope fails at install and a 5.x pin installs the old API. `@midnight-ntwrk/compact-runtime` is the exception: compiled contracts import it under that name. The protocol package's `/ledger` and `/compact-runtime` subpaths are now `/v9` and `/v9/compact-runtime`, and the network-ID package is gone.
3. **Names that moved, changed shape or never existed.** In 6.0.0 the network ID travels as `config: { networkId, ttlSeconds }` on the providers, a hand-written wallet provider goes through `createLedger9WalletProvider`, a contract state read needs `read.contractState.deserialize({ v9: ContractState }).data`, `createKeystore` takes `{ kind: 'schnorr', secret }`, and compact-runtime 0.22.0's `createCircuitContext` takes one options object, with circuits returning promises. Models also invent names; tsc's "Did you mean" often points at a type, not the function.
4. **A custom registry.** An `.npmrc` or `.yarnrc.yml` line that sends a Midnight scope to GitHub Packages. Every Midnight package is on public npm.
5. **The DApp connector before 4.0.** Up to 3.0.0 a page called `window.midnight.<key>.enable()`; from 4.0 it calls `connect(networkId)` on an `InitialAPI`. The 4.0.1 typings didn't load under NodeNext resolution, so with `skipLibCheck` every connector type was silently `any`; 4.1.0's load (**measured**).

## Before you start

- **You need** Node 20 or later and the project's files. The checker needs no install and no network.
- **Safety.** Every Diagnose step only reads files. Remediation edits `package.json`, imports and config files in the user's project; nothing signs or submits a transaction.

## Diagnose

1. **Which lines are wrong?** Run the checker on the project:

   ```sh
   node runbooks/sdk-ai-generated-code-errors-runbook/scripts/check-sdk.mjs <project directory>
   ```

   It reads every `package.json`, `tsconfig*.json`, `.npmrc`, `.yarnrc(.yml)` and source file, skipping `node_modules`, `dist` and `build`, and compares them with `scripts/sdk-index.json`: every export and published version of the network set and the generations before it. Expect one line per problem, then a count:

   ```text
   Scope: 2 import(s) or pin(s) use `@midnight-ntwrk/` names. … Rename those first, then fix what is left below.

   package.json:5: `@midnight-ntwrk/midnight-js-contracts` stops at 5.0.1 (… fails: npm ETARGET, No matching version found); Midnight.js 6.0.0 is published only as `@midnightntwrk/midnight-js-contracts`. …
   package.json:6: `@midnight-ntwrk/midnight-js-network-id` is the network-ID package, last published at 4.1.1: … Remove it and pass the network as `config: { networkId: '<network>', ttlSeconds: 3600 }` on the provider set …
   src/deploy.ts:3: `@midnightntwrk/midnight-js-protocol` has no `./ledger` subpath … Import from `@midnightntwrk/midnight-js-protocol/v9`.

   5 finding(s) in 2 of 2 file(s), against the network set (Midnight.js 6.0.0, wallet SDK 2.0.1, compact-runtime 0.22.0, dapp-connector-api 4.1.0; index 2026-12-14).
   ```

   On Midnight's own example code (midnight-examples `main`) and on projects mnkit generates, it reports nothing (**measured**).

   Exit 0 means no findings: go to Diagnose 3. Exit 2 means findings: Remediation 1 to 4. Exit 1 means it couldn't run.

2. **Only have the error text?** Paste it:

   ```sh
   node runbooks/sdk-ai-generated-code-errors-runbook/scripts/check-sdk.mjs --explain "<error text>"
   ```

   It says what the error means and what to use instead, and exits 2 for an error it doesn't know, such as a Compact compiler error (see Not this runbook).

3. **Quiet checker, still failing?** Install the network set (Remediation 1), then run `npx tsc --noEmit`, then import the contract. `Version mismatch` and runtime errors only appear at run time: route those by Not this runbook.

## Remediation

1. **Install the network set exactly, from one scope.** Pin the versions the [support matrix](https://docs.midnight.network/relnotes/support-matrix) lists, not `latest`. Use `@midnightntwrk/` for Midnight.js, testkit-js, the wallet SDK and the DApp connector, and keep `@midnight-ntwrk/compact-runtime` at the version the matrix lists. Delete `node_modules` and the lockfile after changing scopes, then `npm ls` shows one copy of each package.

   *Trade-off:* a project on an older set moves every import at once; Remediation 2 lists them.

2. **Replace each flagged name with the form the checker gives.** Where it says a name never existed, rewrite that part from the docs page for the task, not from the assistant.

   *Trade-off:* none; the old names don't compile against the set.

3. **Remove custom registries.** Delete any `@midnight-ntwrk:registry=` or `@midnightntwrk:registry=` line from `.npmrc` and the matching `npmScopes` entry from `.yarnrc.yml`.

4. **Move the DApp connector to `@midnightntwrk/dapp-connector-api` at the matrix version,** and replace `enable()` with `connect(networkId)`. Don't redeclare `window.midnight`: the package declares it.

   *Trade-off:* a page written for 3.0.0 needs its connect flow rewritten, not renamed.

5. **Give the assistant the ground truth.** Point it at the support matrix and the docs page for the task, or use the [Midnight Expert](https://docs.midnight.network/ai-integration/midnight-expert) plugins, and run the checker on what it writes before you install.

## Confirm fixed

- The checker exits 0 on the project.
- `npm install` succeeds and `npm ls @midnight-ntwrk/compact-runtime @midnightntwrk/wallet-sdk` shows one copy of each, at the matrix versions.
- `npx tsc --noEmit` reports no error naming a Midnight package.
- The contract imports and a first circuit call runs without `Version mismatch` or `is not a function`.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- The checker flags a line in Midnight's own example code, or a name the support matrix set does export. The index is stale or wrong.
- The checker is quiet, the versions match the matrix, and `tsc` still reports a missing Midnight export.
- A source in Key identifiers disagrees with its row and no step covers that.

Include the checker's output, the `package.json`, and the first `tsc` or Node error. Remove any seed, mnemonic or token first.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under the same path in `node_modules`.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| Midnight.js 6 serves the ledger 9 runtime under `/v9` | `npm:@midnightntwrk/midnight-js-protocol@6.0.0/package.json` | `"./v9/compact-runtime"` |
| A state read is deserialized before `ledger()` | `npm:@midnightntwrk/midnight-js-types@6.0.0/dist/index.d.ts` | `read.contractState.deserialize({ v9: ContractState }).data` |
| A hand-written wallet goes through `createLedger9WalletProvider` | `npm:@midnightntwrk/midnight-js-types@6.0.0/dist/index.d.ts` | `declare const createLedger9WalletProvider: (impl: Ledger9WalletProvider) => WalletProvider;` |
| The providers carry the network config | `npm:@midnightntwrk/midnight-js-types@6.0.0/dist/index.d.ts` | `readonly ttlSeconds: number;` |
| `createCircuitContext` takes one options object | `npm:@midnight-ntwrk/compact-runtime@0.22.0/dist/circuit-context.d.ts` | `export declare const createCircuitContext: <PS>({ circuitId` |
| The runtime checks the compiled version exactly | `npm:@midnight-ntwrk/compact-runtime@0.22.0/dist/version.js` | `Version mismatch: compiled code expects` |
| `createKeystore` takes a schnorr key object | `npm:@midnightntwrk/wallet-sdk-unshielded-wallet@4.0.1/dist/UnshieldedWallet.d.ts` | `createKeystore({ kind: 'schnorr', secret }, NetworkId.NetworkId.Undeployed)` |
| The 4.1.0 connector typings load under NodeNext | `npm:@midnightntwrk/dapp-connector-api@4.1.0/dist/index.d.ts` | `export * from './globals.js';` |
| testkit-js 6 depends on wallet SDK 2.0.1 | `npm:@midnightntwrk/testkit-js@6.0.0/package.json` | `"@midnightntwrk/wallet-sdk": "2.0.1"` |
| Which names are in which scope | `github:midnightntwrk/midnight-examples/toolchain.json` | `Midnight.js, testkit-js and dapp-connector-api are published under @midnightntwrk; compact-runtime is still @midnight-ntwrk` |

## Reference material

- **Measurements:** the corpus, the false-positive runs and how the index was built are in [scripts/check-sdk.NOTES.md](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/sdk-ai-generated-code-errors-runbook/scripts/check-sdk.NOTES.md).
- **Script:** [scripts/check-sdk.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/sdk-ai-generated-code-errors-runbook/scripts/check-sdk.mjs) reads the project and prints each line that the network set doesn't have, with the fix. It reads files only and signs nothing. Exit 0 clean, 2 findings, 1 couldn't run.
- **Index:** [scripts/gen-sdk-index.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/sdk-ai-generated-code-errors-runbook/scripts/gen-sdk-index.mjs) rebuilds `sdk-index.json` from installed projects when the set moves.
