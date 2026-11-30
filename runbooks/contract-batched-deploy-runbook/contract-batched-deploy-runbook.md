---
title: "Contract too large to deploy in one block"
when_to_use: "A contract with many exported circuits fails to deploy with exceeded block limit in transaction fee computation, or 1010 Transaction would exhaust the block limits, and has to go in batches"
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-09-29"
last_reviewed: "2026-11-30"
error_strings:
  - "exceeded block limit in transaction fee computation"
  - "Transaction would exhaust the block limits"
  - "Not registered on the deployed state"
  - "is undefined for contract"
  - "expected header tag 'midnight:verifier-key[v6]:', got 'midnight:verifier-key[v7]:'"
review_when:
  - "midnight-js adds a way to deploy some circuits only, or to insert several verifier keys in one transaction: use it and retire batch-deploy.ts"
  - "A node release changes how a transaction's cost becomes block weight: re-measure the ceiling (60.7% of bytesWritten was included and 64.7% refused on node 2.1.101) and the 0.6 default headroom in both scripts"
  - "A new ledger era: the verifier-key header, the key version both scripts use, and the package both scripts import all change"
---

# Runbook: Deploying a contract too large for one block ("exceeded block limit" / "would exhaust the block limits")

A contract with many exported circuits can't be deployed in one transaction: its verifier keys,
one per circuit, write more than a block allows. Deploy it in batches: the contract with the keys
that fit, then each remaining key in its own signed maintenance transaction. [`scripts/measure-deploy-cost.mjs`](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-batched-deploy-runbook/scripts/measure-deploy-cost.mjs)
tells you whether you need to, offline, and
[`scripts/batch-deploy.ts`](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-batched-deploy-runbook/scripts/batch-deploy.ts)
does it, resumably.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**,
**inferred** or **not tested** has none, so trust it less. Measurements: a local network on the
Mainnet versions, midnight-js 5.0.1, and a 40-circuit contract from Compact 0.36.1.

## Symptom

midnight-js 5 wraps both deploy failures in `ProviderFailedError`: follow `.cause` to the reason (**measured**).

| If you see | Go to |
|---|---|
| `ProviderFailedError: balanceTx rejected the transaction`, with `exceeded block limit in transaction fee computation` on the `cause` chain | Diagnose 1 |
| `ProviderFailedError: submitTx rejected the transaction`, with `RpcError: 1010: Invalid Transaction: Transaction would exhaust the block limits` on the `cause` chain | Diagnose 1 |
| The deploy hangs with the CPU idle and never lands | Diagnose 1; if it fits, Stop and escalate (seen once on ledger 8, **not tested** on ledger 9) |
| `ContractTypeError: ... is not the expected contract type. Not registered on the deployed state: <circuits>` from `findDeployedContract`, after a batched deploy | Remediation 2, step 3: batch 1 landed, the rest didn't |
| `Operation '<circuit>' is undefined for contract '<address>'` when calling a circuit, after a batched deploy | Remediation 2, step 3 |
| `expected header tag 'midnight:verifier-key[v6]:', got 'midnight:verifier-key[v7]:'` from `measure-deploy-cost.mjs` | Diagnose 2: your copy is the old ledger 8 script |

### Not this runbook

- **A call, not a deploy, rejected with `Custom error: 111`.** One call writes too much. See the
  [1010 runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).
- **`EraMismatchError`, or `measure-deploy-cost.mjs` says the keys were built for ledger 8.** The
  contract was compiled with Compact 0.35 or earlier (**measured**: 0.35.0 still writes ledger 8 keys). See the
  [version mismatch runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md).
- **The deploy hangs with the CPU pinned and memory growing.** That's the
  [DUST balancing hang](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/wallet-dust-balancing-hang-runbook/wallet-dust-balancing-hang-runbook.md).
- **An account or rate limit.** `would exhaust the block limits` is the block's capacity: waiting
  or switching accounts doesn't help.

## Root cause

1. **Every circuit's key goes into the deploy.** midnight-js writes the verifier key of every
   provable circuit into the contract's initial state and has no option to deploy only some. A
   deploy writes about 1.2 times its key bytes, plus the constructor's ledger data (**measured**);
   30,000 `bytesWritten` is about 25,000 bytes of keys.
2. **A block allows 50,000 `bytesWritten`, and one transaction gets less.** The ledger refuses a
   transaction over the whole limit while pricing it, which is the `balanceTx` error. The node
   gives ordinary transactions 75% of a block's weight, minus each block's own overhead, and
   refuses anything heavier with 1010. On node 2.1.101 a deploy at 60.7% of `bytesWritten` was
   included and one at 64.7% refused (**measured**). Both scripts stop at 60% to keep a margin.
3. **The ledger accepts a deploy with some circuits, and keys added later.** A maintenance update
   signed by the contract maintenance authority (CMA) can insert the missing keys. midnight-js's
   `submitInsertVerifierKeyTx` inserts one per transaction, costing about the key's size plus 110
   `bytesWritten` (**measured**), which fits easily.

## Before you start

- **You need** the compiled contract with its keys (`<out>/keys/*.verifier`; not built with
  `--skip-zk`) from Compact 0.36 or later, where `<out>` is the compiler's output directory; and,
  for Diagnose 3 and Remediation 2, the DApp project that already deploys the contract, on
  midnight-js 5.0.1.
- **Safety.** Diagnose 1 and 2 are offline. Diagnose 3 uses the DApp's providers but signs and
  sends nothing. Remediation 2 is a dry run until you
  pass `execute: true`; then it signs with your wallet and the CMA key, submits, and pays DUST
  fees. The user runs it, with their own providers. Never ask for their seed, wallet or CMA key.

## Diagnose

1. **How many keys, and how big?**

   ```sh
   ls <out>/keys/*.verifier | wc -l
   cat <out>/keys/*.verifier | wc -c
   ```

   Over about 25,000 bytes of keys is near the limit: go to step 2. Well under it, the block limit
   isn't the cause: Stop and escalate.

2. **Price the deploy against the block limits.**

   ```sh
   mkdir /tmp/measure && cd /tmp/measure && npm i @midnight-ntwrk/ledger-v9@1.0.2
   curl -fsSLO https://raw.githubusercontent.com/midnightntwrk/servicedesk/main/runbooks/contract-batched-deploy-runbook/scripts/measure-deploy-cost.mjs
   node measure-deploy-cost.mjs <out>
   ```

   - Exit 3, `DOES NOT FIT` or `over 60% of it`: the deploy needs batching. Go to Remediation.
   - Exit 0 with `fits in one block`: a plain `deployContract` should work. If it prints
     `within 10 points of the 60% headroom`, or the deploy was rejected anyway, the constructor's
     ledger data may tip it over: go to step 3.
   - Exit 2: bad input. The message says which: no keys (compile without `--skip-zk`), keys built
     for ledger 8 (see Not this runbook), or a bad `--params` file (drop it).

   Without `--params` it uses the node 2.1.101 limits, the same on every network (Key
   identifiers). The script leaves out what the constructor writes: add an estimate with
   `--state-bytes <N>`.

3. **Get the exact figure.** Run `batch-deploy.ts` as a dry run (Remediation 2, step 1). It runs
   the constructor and prices the real deploy. If it puts every circuit in batch 1 and the deploy
   was still rejected with 1010, Stop and escalate.

## Remediation

1. **Shrink the deploy.** Helpers that aren't exported, and `export pure circuit`s, get no key
   (**measured** on Compact 0.36.1). Unexport helpers, make pure what can be, or merge
   near-duplicate entry points into one circuit with a selector argument. Then rerun Diagnose 2.

   *Trade-off:* it changes the contract's API, and a merged circuit can cost more to prove.

2. **Deploy in batches with
   [`batch-deploy.ts`](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-batched-deploy-runbook/scripts/batch-deploy.ts).**
   Try Remediation 1 first if the contract's API can still change. Copy the script into the DApp
   project next to the code that calls `deployContract`. Setup and options are in
   [`batch-deploy.NOTES.md`](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-batched-deploy-runbook/scripts/batch-deploy.NOTES.md).
   1. **Dry run** (the default). It builds the full deploy, keeps as many circuits as fit in 60% of
      a block (`priorityCircuits` first, then compiled order) and prints the plan.
   2. **Execute** with `execute: true`. It stores the CMA key, and the initial private state if
      there is one, under the new address before submitting, and prints the address. Batch 1 is
      the deploy; then one `submitInsertVerifierKeyTx` per remaining circuit, one at a time. Keep
      the printed address with your backup of the private state store.
   3. **If it stops part way**, wait a few blocks for any insert still in flight, then run it again
      with `contractAddress: '<printed address>'`. It reads the chain and inserts only the missing
      keys. If it stops with `recompiled?`, see the caveats. Not sure batch 1 landed? Dry-run with
      the printed address first: `no contract state on chain` means it didn't (or the address is
      wrong). Check again after a few blocks, then run without `contractAddress`. Running
      `execute: true` blind deploys a second contract. Lost the address: Stop and escalate.
   4. **When every key is in**, use `findDeployedContract` as usual.

   *Trade-off:* one transaction per remaining circuit, each paying DUST, run one after another.

3. **Split the contract** into several that call each other or share state by design.

   *Trade-off:* a redesign with cross-contract calls, worth it only for a contract still growing.

4. **Insert several keys per transaction.** The ledger accepts many inserts in one maintenance
   update, but midnight-js has no API for it.

   *Trade-off:* you build and sign the update yourself with the CMA key.

### Caveats for Remediation 2

- **The CMA key is the only way to finish.** It's in the private state provider under the contract
  address. Lose it and the missing circuits can never be added: back up the store, or pass your
  own `signingKey`.
- **Until every key is in, the contract is partly usable.** Circuits with a key can be called
  through `createCircuitCallTxInterface` (**measured**). Put admin circuits in `priorityCircuits`,
  and don't announce the address until the last insert lands.
- **One run at a time.** Each update signs the authority's counter, so a second one in flight lands
  as a partial success with error 108, fee still paid (**measured** on ledger 8).
- **An insert never overwrites a key.** A key already there gives a partial success with error
  107, fee paid (**measured** on ledger 8); the script checks the chain first. To change a key, remove it with
  `submitRemoveVerifierKeyTx`, then insert.
- **Don't recompile mid-deploy.** New keys won't match the ones on chain, and a removed or renamed
  circuit stays there. Finish with the original build, or remove the stale circuits and insert the
  new keys.
- **The dry run's address isn't the real one** (it has a random nonce, **measured**). Use the one
  `execute: true` prints.
- **If batch 1 is rejected**, nothing landed. Lower `budget.headroom` (to 0.5, say) and run again
  without `contractAddress`.

## Confirm fixed

- The `execute: true` run ends with `All <N> circuits have verifier keys`.
- `findDeployedContract` returns without `ContractTypeError`.
- A call to the last circuit inserted succeeds.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- Diagnose says the deploy fits, but it's still rejected with a block-limit error, or hangs.
- An insert is rejected with 1010, or with anything but 107 or 108.
- The contract address or the CMA key is lost with circuits still missing. Don't redeploy over an
  announced address without telling its users.
- A source in Key identifiers disagrees with its row.

Include the measure script's output, the dry-run plan, the contract address and the error's full
`cause` chain. Never a seed, wallet file or CMA key.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| A block allows 50,000 bytesWritten on Mainnet | `github:midnightntwrk/midnight-node/res/mainnet/ledger-parameters-config.json` | `"bytesWritten": 50000` |
| The same on Preprod | `github:midnightntwrk/midnight-node/res/preprod/ledger-parameters-config.json` | `"bytesWritten": 50000` |
| The same on Preview | `github:midnightntwrk/midnight-node/res/preview/ledger-parameters-config.json` | `"bytesWritten": 50000` |
| Ordinary transactions get 75% of a block's weight | `github:midnightntwrk/midnight-node/runtime/src/lib.rs` | `NORMAL_DISPATCH_RATIO: Perbill = Perbill::from_percent(75)` |
| The ledger's error for a transaction over a whole block | `github:midnightntwrk/midnight-ledger/ledger/src/error.rs` | `exceeded block limit in transaction fee computation` |
| Node error codes 107 and 108 on ledger 9 | `github:midnightntwrk/midnight-node/ledger/src/ledger_9/types.rs` | `InvalidError::VerifierKeyAlreadyPresent => 107` `InvalidError::ReplayCounterMismatch => 108` |
| Every network runs midnight-js 5.0.1 | `github:midnightntwrk/midnight-docs/docs/relnotes/support-matrix.json` | `"tag": "v5.0.1", "npmPackage": "@midnight-ntwrk/midnight-js"` |
| Every network runs Compact 0.36.1 | `github:midnightntwrk/midnight-docs/docs/relnotes/support-matrix.json` | `"version": "0.36.1", "tag": "compactc-v0.36.1"` |
| midnight-js inserts one key per transaction, on ledger 9 | `npm:@midnight-ntwrk/midnight-js-contracts@5.0.1/dist/index.d.ts` | `circuitId: Contract.ProvableCircuitId<C>, newVk: VerifierKey): Promise<Ledger9FinalizedMaintenanceTxData>;` |
| findDeployedContract names the circuits with no key | `npm:@midnight-ntwrk/midnight-js-contracts@5.0.1/dist/index.js` | `Not registered on the deployed state: ` |
| The error for a call to a circuit with no key | `npm:@midnight-ntwrk/midnight-js-contracts@5.0.1/dist/index.js` | `is undefined for contract '` |
| midnight-js reports a provider's rejection with the reason on cause | `npm:@midnight-ntwrk/midnight-js-contracts@5.0.1/dist/index.js` | `rejected the transaction` |
| Ledger 9 verifier keys are inserted at version v4, which both scripts use | `npm:@midnight-ntwrk/compact-js@3.0.2/dist/esm/effect/internal/ledger/v9.js` | `const CONTRACT_OPERATION_VERSION = 'v4';` |
| The default contract maintenance authority is one key with threshold 1 | `npm:@midnight-ntwrk/compact-js@3.0.2/dist/esm/effect/internal/executable.js` | `const DEFAULT_CMA_THRESHOLD = 1;` |
| The docs send 1010 "would exhaust the block limits" here | `github:midnightntwrk/midnight-docs/docs/troubleshoot/decode-1010-transaction-rejection-errors.mdx` | `contract-batched-deploy-runbook` |

## Reference material

- **Scripts:** linked from Diagnose 2 and Remediation 2.
- **Upstream:** [servicedesk#225](https://github.com/midnightntwrk/servicedesk/issues/225) (the
  hidden 1010 reason) and [servicedesk#226](https://github.com/midnightntwrk/servicedesk/issues/226)
  (subset deploy and multi-insert API), both closed as "addressed in dev tooling for now".
