# Notes: running `batch-deploy.ts`

How to set up and run the batched deploy from
[contract-batched-deploy-runbook](../contract-batched-deploy-runbook.md), and what was verified
before it was handed out. **The user runs it**, in their own DApp repo, with their own wallet and
providers. Never ask for their seed, wallet file or CMA signing key.

## Where it goes

Copy `batch-deploy.ts` into the DApp repo that already deploys the contract, next to the code that
builds `ContractProviders` and calls `deployContract`. It imports only published packages, so no
relative imports need fixing:

- `@midnight-ntwrk/midnight-js-contracts`
- `@midnight-ntwrk/midnight-js-protocol` (`/v9`, `/v9/compact-js`, `/v9/compact-runtime`)
- `@midnight-ntwrk/midnight-js-types`

Before the first real run, check that the project has one copy of the types package:
`npm ls @midnight-ntwrk/midnight-js-types` should show a single version (deduped).
midnight-js 5's `submitTx` refuses a transaction sealed by a different copy, and the script would
already have stored the CMA key for an address that never gets deployed.

It is written and type-checked against **midnight-js 5.0.1**, for contracts compiled with Compact
0.36 or later (ledger 9). It doesn't handle ledger 8 contracts, which no network deploys now. On
another midnight-js version, re-check the imports and signatures listed under "Re-verify when
versions move".

## Usage

Replace the `deployContract` call with this:

```ts
import { batchDeploy } from './batch-deploy';

// 1. Dry run (default) — prints the plan, submits nothing, touches no private state.
await batchDeploy(providers, {
  compiledContract,                 // same CompiledContract you pass to deployContract
  args: [/* constructor args */],
  // privateStateId / initialPrivateState — same as deployContract, if the contract has private state
  priorityCircuits: ['pause', 'setAdmin'], // optional: deploy these first
});

// 2. Real run.
const r = await batchDeploy(providers, { compiledContract, args: [...], execute: true });

// 3. If interrupted: resume with the address printed by step 2.
await batchDeploy(providers, { compiledContract, contractAddress: '<addr>', execute: true });

// 4. Afterwards, as normal:
const contract = await findDeployedContract(providers, { compiledContract, contractAddress: r.contractAddress! });
```

Options:

- `budget` overrides the network limits. The default is `MAINNET_BUDGET`, with `headroom: 0.6`.
  Mainnet, Preprod and Preview have the same limits at node 2.1.101. Don't raise the headroom:
  - The node's weight check lets a single tx use only part of a block.
  - On node 2.1.101, a deploy at 60.7% of `bytesWritten` (before balancing) was included and one
    at 64.7% was rejected with RPC 1010. On node 0.22.1 (ledger 8) the line was between 62.6% and
    68.1%, and at 0.7 and 0.8 the first batch was rejected, once by a call that simply hung.
- `signingKey` sets your own CMA key (see the runbook caveats).
- `log` redirects the output.

**Test on preview or preprod first.** Mainnet transactions cost real DUST.

## What the script does, precisely

1. It reads every provable circuit ID (`ContractExecutable.make(compiledContract).getProvableCircuitIds()`)
   and its key (`zkConfigProvider.getVerifierKeys`).
2. It calls the SDK's `createUnprovenDeployTx`. This runs the constructor locally and builds the
   full deploy tx, with every key, without submitting it. midnight-js 5 hands the tx back sealed;
   the script decodes it with the ledger 9 `Transaction`.
3. It **rewrites that tx in place** (`restrictDeployTo`):
   - It builds a new ledger `ContractState` holding the constructor's `data`,
     `maintenanceAuthority` and `balance`, plus only the chosen operations.
   - It wraps that state in a fresh `ContractDeploy`, swaps it into the intent, and reassigns
     `tx.intents`. The tx is unproven and unbound, so the binding is recomputed.
   - The Zswap offers built by the SDK are kept unchanged, so constructor-minted coins still work.
4. It adds circuits one by one, in priority/compiled order, while
   `tx.cost(LedgerParameters.initialParameters())` and the tx size stay within `headroom × limit`.
   It stops at the first circuit that doesn't fit, even if a smaller one later would. It compares against the limits in `budget`, not the ones
   in `initialParameters`, whose `blockUsage` is lower than mainnet's.
5. With `execute: true`:
   1. It saves the signing key (`setSigningKey`) and, if `privateStateId` is given, the initial
      private state (`forContract(address).set`), **before** the deploy is submitted.
      (midnight-js's own deploy stores both only after finalization, so a crash in between loses
      them.)
   2. It seals the tx again and submits it with `submitTx` (prove → balance → submit), and throws
      `TxFailedError` on anything other than `SucceedEntirely`.
   3. It calls `submitInsertVerifierKeyTx` for each remaining circuit, one at a time.

## Verified for ledger 9 (2026-11-30)

### Live, on a local stack

The stack: `midnightntwrk/midnight-node:2.1.101`, `indexer-standalone:4.4.101` and
`proof-server:9.0.2` (the Mainnet set, as in midnight-examples' `compose.yml`), `CFG_PRESET=dev`,
which has the same limits as Mainnet. The wallet was testkit-js 5.0.1's from the genesis seed
`...0001`, with midnight-js 5.0.1 and wallet SDK 2.0.1. The contract had 40 circuits, compiled with
Compact 0.36.1 (64,104 key bytes; keys 1,353 to 2,121 B).

- **One-shot `deployContract`:** `ProviderFailedError: balanceTx rejected the transaction`, with
  `exceeded block limit in transaction fee computation` three causes down. Nothing submitted.
- **Ceiling:** subset deploys of 15 circuits (30,359 `bytesWritten` before balancing, 60.7%) were
  included; 16 (32,371, 64.7%), 17 and 18 were rejected at once with `ProviderFailedError: submitTx
  rejected the transaction`, cause `RpcError: 1010: Invalid Transaction: Transaction would exhaust
  the block limits`.
- **`batchDeploy` with `execute: true`, default budget, `priorityCircuits: ['c40']`:** batch 1 was
  15 circuits (stopped at `c15`: 32,371 > 30,000), finalized in block 126; inserts of c15, c16 and
  c17 followed about 17 s apart, then a simulated crash.
- **Partial state:** `findDeployedContract` threw `ContractTypeError: ... Not registered on the
  deployed state: c18, ..., c39`. `c40` (batch 1) and `c15` (inserted) were called successfully.
  `c39` failed before submission with `Operation 'c39' is undefined for contract '<address>'`.
- **Resume with `contractAddress`:** it found 18/40 on chain and inserted the rest. One resume run
  stopped making progress at 35/40 with nothing in the node's pool and the indexer caught up; it
  was killed and run again, found 35/40, and finished. Cause not found. Inserts took 17 to 85 s
  each as the local node's block time stretched after a committee rotation. Then
  `findDeployedContract` succeeded, a `c39` call returned `SucceedEntirely`, and 40 operations were
  on chain.

### Offline

- `tsc --strict` against the midnight-js 5.0.1 packages: clean.
- `ledger-v9` 1.0.2: the `restrictDeployTo` rewrite keeps the chosen operations through a
  serialize and deserialize; a key insert costs the key's size plus about 106 `bytesWritten`
  (1,459 for a 1,353 B key, 2,227 for 2,121 B); a full deploy about 1.22 times its key bytes.
- compact-js 3.0.2 inserts ledger 9 keys at version `'v4'`; `'v3'` refuses a 0.36.1 key.
- Compilers 0.31.1, 0.34.0 and 0.35.0 write `verifier-key[v6]` (ledger 8); 0.36.0 and 0.36.1 write
  `[v7]`.

The ledger 8 checks of 2026-09-29 (counter mismatch → 108, duplicate insert → 107, a wrong CMA key
rejected at well-formedness, stub-provider tests of the resume logic) were not repeated on ledger 9.

**Not yet verified:** Preview, Preprod or Mainnet.

## Re-verify when versions move

- midnight-js still exports `createUnprovenDeployTx`, `submitTx`, `submitInsertVerifierKeyTx`,
  `TxFailedError` and `verifierKeysEqual` from `@midnight-ntwrk/midnight-js-contracts`, and the
  `Ledger9*` provider and deploy-option types.
- `deployContract` still has no option to deploy some circuits, and there is still no
  multi-insert API. If either appears upstream, use it and retire this script.
- The sealed-transaction and serialized-state handles (`LedgerTransaction.seal`,
  `.deserialize({ v9: ... })`) keep their shapes.
- Ledger `Intent.actions`, `Transaction.intents` (setter), `ContractState` (`data`,
  `maintenanceAuthority`, `balance`, `setOperation`) and `Transaction.cost` keep their shapes.
- The network limits in `midnight-node/res/<net>/ledger-parameters-config.json`, especially
  `bytesWritten`, and the node's ceiling for one transaction.
