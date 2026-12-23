---
title: "Upgrading a deployed contract in place: new circuits, changed circuits, and the maintenance key"
when_to_use: "A team wants to add, change or remove a circuit on a deployed contract without redeploying, or the new build fails against the deployed contract (Not registered on the deployed state, Deployed verifier key differs from the local one, already defined, index out of bounds), or the maintenance key stopped working."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-12-22"
last_reviewed: "2026-12-22"
error_strings:
  - "Deployed verifier key differs from the local one"
  - "Not registered on the deployed state"
  - "is already defined for contract at address"
  - "Custom error: 135"
  - "index out of bounds in idx"
review_when:
  - "The ledger or midnight-js gains a way to extend a deployed contract's ledger state, or to insert a key over an existing one: Remediation 2 and 4 change."
  - "midnight-js stops sharing one signing key store across private state stores, or findDeployedContract stops storing a passed signingKey: rerun the overwrite check and re-read Remediation 5."
---

# Runbook: Upgrading a deployed contract in place

A deployed contract's circuits can change through maintenance updates, signed by its maintenance authority: insert a circuit's verifier key, remove one, or replace the authority. That covers adding a circuit and changing a circuit's logic over the ledger fields the contract already has. It doesn't cover new ledger fields: the update goes through and the new circuit can never run. Everything hangs on the maintenance key, which midnight-js stores where another store can overwrite it. This runbook gives the order of steps, what each error means, and how to keep the key.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**, **inferred** or **not tested** has none, so trust it less.

## Symptom

Messages **measured** on a local network (node 2.1.300) with Compact 0.37.0 and Midnight.js 6.0.0; adding a circuit also on Preview and Preprod with the previous releases. Print the whole chain: `for (let e: any = err; e; e = e.cause) console.log(e.message)`.

| If you see | Go to |
|---|---|
| `ContractTypeError: ... is not the expected contract type. Not registered on the deployed state: <circuits>` from `findDeployedContract` with the new build | Diagnose 1 |
| `Operation '<circuit>' is undefined for contract '<address>'` calling a circuit the new build added | Diagnose 1 |
| `ContractTypeError: ... Deployed verifier key differs from the local one: <circuits>` | Diagnose 1 |
| `proveTx rejected the transaction (circuit '<c>')` with `No ZK artifact bundle matches the deployed verifier key` under it | Diagnose 2 |
| `Circuit '<c>' is already defined for contract at address '<address>'` from `insertVerifierKey` | Remediation 2 |
| `invalid operation for type: index out of bounds in idx: N >= N`, from the DApp's `ledger()` or a new circuit | Remediation 4 |
| `1010: Invalid Transaction: Custom error: 135` on a maintenance update, under `submitTx rejected the transaction` | Diagnose 3 |

### Not this runbook

- **`Not registered on the deployed state` after a deploy split into batches:** see [contract too large to deploy](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-batched-deploy-runbook/contract-batched-deploy-runbook.md).
- **`Custom error: 138` or another code** on a maintenance update: see [Node rejection codes](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).
- **A cross-contract call into the upgraded contract fails to bind:** see [cross-contract call errors](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-cross-contract-call-errors-runbook/contract-cross-contract-call-errors-runbook.md).

## Root cause

A deployed contract keeps one verifier key per circuit, and its ledger state. A call proves against the deployed key, and midnight-js compares your build's keys with the deployed ones first.

1. **A circuit is its verifier key.** Adding a circuit is inserting its key. Changing a circuit's logic gives it a new key, and a key can't be inserted where one exists, so the old one is removed first.
2. **The ledger layout is fixed at deploy.** A circuit that uses a ledger field the deployed state lacks is accepted as a key, then fails at run time, and a build with the extra field can't decode the state (**measured**, with the field appended at the end).
3. **Only the authority can sign.** `deployContract` samples a maintenance key and stores it in the private state provider's signing key store under the address. Every private state store using the same database folder and wallet shares that signing key store by default, and `findDeployedContract` with a `signingKey` option writes that key into it, replacing the deployer's (**measured**). Any other key gets 135.

## Before you start

- **You need** the deployed address, the build it was deployed from, the new build, and the providers of the store that deployed it.
- **Safety.** Diagnose is read-only. Each remediation submits a maintenance transaction signed with the maintenance key, pays a DUST fee, and changes the live contract for every client. Run it on Preview or Preprod first: deploy the old build there, then apply the same updates. Never log or share the maintenance key; whoever holds it controls the contract.

## Diagnose

1. **List what differs.** Run `findDeployedContract` with the new build:

   ```ts
   try { await findDeployedContract(providers, { contractAddress, compiledContract: newBuild }); }
   catch (e: any) { console.log(e.missingCircuitIds, e.mismatchedCircuitIds); }
   ```

   First check the ledger fields: if the new build declares any `export ledger` field the deployed build doesn't, go to Remediation 4, whatever else differs. Otherwise `missingCircuitIds` are new circuits (Remediation 1) and `mismatchedCircuitIds` are circuits whose logic changed (Remediation 2). No error means the deployed keys already match.

2. **For a client failing with `No ZK artifact bundle matches`,** the deployed key isn't the one in its build. After an intended upgrade, ship that client the new build. If nobody changed the contract, compare builds: a key changes when the circuit's code, the ledger fields it uses or the compiler changes (**inferred**); see [toolchain version mismatch](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md) for a compiler change.

3. **For 135, check which key the store holds.** Run this with the providers of the process that got 135:

   ```ts
   const sk = await providers.privateStateProvider.getSigningKey(contractAddress);
   console.log(sk === null ? 'no key stored' : 'key stored');
   ```

   `no key stored`: this store and folder never held the key. Use the process, machine and database folder that deployed the contract. `key stored` while inserts still get 135: the stored key isn't the authority's (**inferred**), usually because a `findDeployedContract` with `signingKey` ran against the same folder and wallet. Restore the deployer's key from a backup (Remediation 5). With no backup the authority can't be recovered: go to Remediation 4 and Stop and escalate.

## Remediation

1. **Add a circuit.** Insert its key from the new build, signed by the authority:

   ```ts
   import { createCircuitMaintenanceTxInterface } from '@midnightntwrk/midnight-js-contracts';
   const vk = await newBuildZkConfigProvider.getVerifierKey('<circuit>');
   await createCircuitMaintenanceTxInterface(providers, '<circuit>', newBuild, contractAddress).insertVerifierKey(vk);
   ```

   One transaction per circuit. Afterwards the new build finds the contract and clients on the old build keep working (**measured**).

   *Trade-off:* a fee per circuit.

2. **Change a circuit's logic.** Keep the old build's `keys/<circuit>.verifier` to roll back. Then remove the old key and insert the new one:

   ```ts
   const m = createCircuitMaintenanceTxInterface(providers, '<circuit>', newBuild, contractAddress);
   await m.removeVerifierKey();
   await m.insertVerifierKey(await newBuildZkConfigProvider.getVerifierKey('<circuit>'));
   ```

   State is kept (**measured**). If the insert fails, the circuit stays off until an insert lands; inserting the old key restores it (**measured**).

   *Trade-off:* no order keeps both builds working. Before the swap the new build fails `findDeployedContract`, after it the old build fails for that circuit (**measured**). Plan a cutover: ship the new build right after the insert lands.

3. **Remove a circuit.** `removeVerifierKey()` alone. Calls to it then fail with `Operation '<c>' is undefined` and cross-contract calls into it can't bind; a removed key can be inserted again (**measured**). If the removal gets 138, see Node rejection codes.

4. **New ledger fields, or a lost authority: deploy a new contract.** The ledger can't add fields to deployed state, so don't insert keys for circuits that use them: the fee buys a circuit that never runs. Deploy the new build at a new address, back up its key (Remediation 5), and move users over. If the old contract's circuits allow it, read its state and write what you need into the new one.

   *Trade-off:* a new address, empty state, and every DApp and caller must move.

5. **Keep the maintenance key safe.** Right after deploying, copy it out and store `JSON.stringify(sk)` in a secrets manager, never in logs:

   ```ts
   const sk = await providers.privateStateProvider.getSigningKey(contractAddress);
   ```

   Pass `signingKey` to `findDeployedContract` only to load the authority key into a store that lacks it. Give each store its own `signingKeyStoreName` in `levelPrivateStateProvider`, or its own database folder, so one can't replace another's key. To restore: back up whatever the store holds now, then `await providers.privateStateProvider.setSigningKey(contractAddress, sk)`. `replaceAuthority(newKey)` hands control to a new key and the old one stops working: back up the new key before you send it.

   *Trade-off:* a copied key is one more place it can leak.

## Confirm fixed

- `findDeployedContract` with the new build returns without `ContractTypeError`.
- Each added or changed circuit runs from the new build, and the DApp's `ledger()` reads the state.
- `getSigningKey(contractAddress)` returns the key you backed up.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- A maintenance update signed with the deployer's key from your backup is rejected with 135.
- The authority key is lost and the contract holds funds or state that can't be moved out.
- `findDeployedContract` with the new build still reports a mismatch after the remove and insert landed.
- A source in Key identifiers disagrees with its row and no step covers that.

Never work around a lost key by sharing a seed or a database folder. Include the address, the network, the step that failed and the printed chain. Remove any seed, key or token first.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| The three maintenance operations, and remove-before-insert | `github:midnightntwrk/midnight-docs/docs/guides/deploy-and-operate.mdx` | `A key must not already exist at that version; remove the old one first.` |
| midnight-js's per-circuit maintenance calls | `npm:@midnightntwrk/midnight-js-contracts/dist/index.d.ts` | `removeVerifierKey(): Promise<Ledger9FinalizedMaintenanceTxData>;` `insertVerifierKey(newVk: VerifierKey): Promise<Ledger9FinalizedMaintenanceTxData>;` |
| The type check's messages | `npm:@midnightntwrk/midnight-js-contracts/dist/index.js` | `Not registered on the deployed state: ` `Deployed verifier key differs from the local one: ` `is already defined for contract at address` |
| Every store shares one signing key store by default | `npm:@midnightntwrk/midnight-js-level-private-state-provider/dist/index.js` | `const MN_LDB_DEFAULT_KEY_STORE_NAME = 'signing-keys';` |
| Reading and restoring the stored key | `npm:@midnightntwrk/midnight-js-types/dist/index.d.ts` | `getSigningKey(address: ContractAddress$2): Promise<SigningKey \| null>;` `setSigningKey(address: ContractAddress$2, signingKey: SigningKey): Promise<void>;` |
| 135 is a maintenance update not signed by the authority | `github:midnightntwrk/midnight-node/ledger/src/ledger_9/types.rs` | `MalformedError::InvalidCommitteeSignature => 135,` |
| Removal's 138 on node 2.1.101 is closed | `issue:midnightntwrk/midnight-node#2375` | `closed` |

## Reference material

- **Measurements:** the runs behind every **measured** claim (Preview and Preprod, Nov 2026, and the local network, Dec 22) are in the pull request that added this runbook.
- **Docs:** [Contract updatability and the maintenance authority](https://docs.midnight.network/guides/deploy-and-operate#contract-updatability-and-the-maintenance-authority), with a tested remove, insert and `replaceAuthority` example.
