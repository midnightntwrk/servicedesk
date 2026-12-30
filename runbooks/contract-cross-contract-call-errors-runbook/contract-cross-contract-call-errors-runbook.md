---
title: "A cross-contract call fails before it is submitted"
when_to_use: "A circuit that calls another contract fails locally, before submission, saying the call could not be bound to an implementation, that re-entrancy or a callee witness is not supported, or that no ZK artifact bundle matches the callee, or a contract that uses a contract type won't compile."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-12-22"
last_reviewed: "2026-12-22"
error_strings:
  - "could not be bound to an implementation"
  - "the module provider has no binding for this address"
  - "the circuit context carries no module provider"
  - "the resolved module does not implement the contract type"
  - "is not among the module's provable circuits"
  - "in the resolved module but"
  - "the deployed contract has no operation for this circuit, or its operation carries no verifier key"
  - "loading the resolved module rejected"
  - "Contract re-entrancy detected"
  - "calls to witnesses in non-root contracts are not yet supported"
  - "No ZK artifact bundle matches the deployed verifier key"
  - "a contract type cannot declare circuit"
  - "contract implements failure"
  - "contract call contract reference might disclose the witness value"
review_when:
  - "compact-runtime lifts the re-entrancy or the non-root witness limit: those rows become wrong. Re-read the toolchain release notes and rerun a call that hits each."
  - "midnight-js changes how a DApp supplies callee modules or keys (contractModuleProvider, nodeZkConfigRegistry): re-check Remediation 1 and 2."
  - "Compact makes `contract implements` check for a proof: the compiler then rejects the bad callees in Diagnose 4, so move them to the compile-time rows."
---

# Runbook: A cross-contract call fails before it is submitted

A circuit that calls another contract (through a `contract` type) runs the callee's circuit on the caller's machine too. So the DApp must supply the callee's compiled module and proving keys, both matching what's deployed, and the callee must be a contract the runtime can call. When one is missing or wrong, the call fails before anything is submitted, in about a second, with no fee (**measured**). Each message names what's missing: find it below, then fix the providers or the contract.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**, **inferred** or **not tested** has none, so trust it less.

## Symptom

Messages **measured** on a local network with Compact 0.37.0 and Midnight.js 6.0.0; the previous releases gave the same text on Preview and Preprod. Print the whole chain and the case name:

```ts
for (let e: any = err; e; e = e.cause) console.log(e.message, e.failure?.kind ?? '');
```

A binding failure reads `Cross-contract call from '<caller address>' to '<callee circuit>' at '<callee address>' through contract type '<Type>' could not be bound to an implementation: <reason>`, with `Error executing circuit '<caller circuit>'` one cause down.

| If the reason or message is | Go to |
|---|---|
| `the circuit context carries no module provider` | Remediation 1 |
| `the module provider has no binding for this address` | Diagnose 2 |
| `the resolved module does not implement the contract type: ...` (a missing circuit, or a different arity or type) | Diagnose 2 |
| `the verifier key for circuit '<c>' is '<hex>' in the resolved module but '<hex>' on chain` | Diagnose 3 |
| `loading the resolved module rejected` | Diagnose 4 |
| `the deployed contract has no operation for this circuit, or its operation carries no verifier key` | Diagnose 6 |
| `proveTx rejected the transaction (circuit '<caller circuit>')` with `No ZK artifact bundle matches the deployed verifier key for contract '[redacted]', circuit '<callee circuit>'` under it | Remediation 2 |
| `Contract re-entrancy detected: '<address>' is already executing on the call stack` | Remediation 3 |
| `Cross-contract callee '<address>' invoked witness '<w>'; calls to witnesses in non-root contracts are not yet supported` | Diagnose 5 |
| `circuit '<c>' is not among the module's provable circuits`, on every call to that callee | Diagnose 5 |
| Compile error `a contract type cannot declare circuit <c> pure`, or `contract implements failure: ... it is declared pure` | Remediation 4 |
| Compile error `contract call contract reference might disclose the witness value`, or `contract call argument N might disclose ...` | Remediation 5 |

### Not this runbook

- **`Custom error: N` from the node:** the transaction was submitted and rejected. See [Node rejection codes](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).
- **`Version mismatch: compiled code expects X, runtime is Y`** importing your own contract: see [toolchain version mismatch](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md).
- **`Operation '<c>' is undefined`** or **`ContractTypeError`** with no cross-contract step: see [upgrading a deployed contract in place](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-upgrade-in-place-runbook/contract-upgrade-in-place-runbook.md).

## Root cause

A deployed contract keeps its verifier keys and state on chain, not its code. To run a cross-contract call, the caller's machine executes the callee's circuit as well, so it needs:

1. **The callee's compiled module, by address.** midnight-js gets it from `contractModuleProvider`. The runtime checks the module against the contract type and its verifier keys against the deployed ones.
2. **The callee's proving keys.** The proof provider must find them, matched by the deployed verifier key.
3. **A callee the runtime supports.** No re-entrant calls (A calls A, or A calls B calls A), no witness calls in the callee, and no callee circuit without a proof: one that touches no ledger state is pure even without the `pure` keyword (**inferred** from the compiler's rules, **measured** for both).

The compiler's `contract implements` check still accepts the last two, a limitation the language reference documents; they fail only at run time (servicedesk#298).

## Before you start

- **You need** the caller's and every callee's compiled output (folders with `contract/index.js`, `keys/` and `zkir/`), the deployed addresses, and the DApp code that builds its providers. Run commands from the DApp's project root.
- **Safety.** Diagnose reads local files only. Diagnose 4 imports a compiled module, which runs its code: the DApp runs that same code on every call, so only use builds you'd ship. Remediation changes the DApp or redeploys a contract, which costs fees.

## Diagnose

1. **Confirm it's a cross-contract call.** The binding line names a callee address, or the message is one of the runtime limits above. If neither, it's not this runbook.

2. **Check the module map.** Find where the providers are built (`grep -rn "contractModuleProvider\|walletProvider" --include=*.ts .`). No `contractModuleProvider` at all is Remediation 1. Otherwise every callee address the call can reach must be a key, as the 64-hex-digit address with no prefix, and its value must import that callee's own compiled `contract/index.js`. `no binding` means the address is missing or misspelled. `does not implement` means it points at another contract's module.

3. **For a verifier key mismatch, find which build each side is.** The first hex is your local build's key, the second the deployed one; each is the sha256 of a `keys/<circuit>.verifier` file (**measured**):

   ```sh
   shasum -a 256 managed/*/keys/<circuit>.verifier
   ```

   If the deployed hash matches a build you have, map that build (Remediation 1). If it matches none, the callee changed on chain, for example its owner upgraded it in place: get the owner's current build. If your build is newer than the chain, put the deployed build back in the map, or have the owner upgrade the deployment.

4. **For `loading the resolved module rejected`, import the module yourself.** The real reason isn't on the error chain (**measured**):

   ```sh
   node -e "import('./managed/<callee>/contract/index.js').then(() => console.log('ok'), e => console.log(e.message))"
   ```

   `Version mismatch: compiled code expects X, runtime is Y` means the callee was compiled by a different Compact release than the one your runtime supports. A rebuild with your compiler gives different verifier keys (**measured**: 0.36.1 and 0.37.0 keys differ), so it then fails Diagnose 3 unless the callee's owner also upgrades the deployment. If the callee isn't yours, ask its owner for a build for your runtime, or move your DApp to the runtime the callee was built for. `ok`, or any other error: Stop and escalate.

5. **For a witness or provability failure, read the callee circuit.** If it calls a witness or touches no ledger state, it can't be called across contracts (Remediation 4). If the callee isn't yours, its owner has to change it.

6. **For `has no operation for this circuit`, the callee lacks that circuit on chain.** Its owner removed the key, or deployed a build without the circuit: a direct call to it fails too, with `Operation '<c>' is undefined` (**measured**). Ask the owner whether it's coming back, and stop calling it until then.

## Remediation

1. **Give the providers the callee modules, and the keys (Remediation 2) with them.**

   ```ts
   import { bundledContractModuleProvider } from '@midnightntwrk/midnight-js-bundled-contract-module-provider';

   const providers = {
     // ...the rest of your providers
     contractModuleProvider: bundledContractModuleProvider(new Map([
       [calleeAddress, () => import('./managed/callee/contract/index.js')],
     ])),
   };
   ```

   A redeploy gives a new address, so keep the map in step with what's deployed. *Trade-off:* the DApp ships every callee's compiled code.

2. **Let the proof provider find the callee's keys.** In Node, give it a registry over every build folder, not one contract's:

   ```ts
   import { nodeZkConfigRegistry } from '@midnightntwrk/midnight-js-node-zk-config-provider';
   import { httpClientProofProvider } from '@midnightntwrk/midnight-js-http-client-proof-provider';

   const zkConfigProvider = await nodeZkConfigRegistry('./managed'); // every folder with keys/ and zkir/
   const proofProvider = httpClientProofProvider({ url: proofServerUrl, zkConfigProvider });
   ```

   Keys are matched by verifier key, so a stale build still fails (Diagnose 3). A browser DApp is **not tested**. *Trade-off:* the DApp ships the callee's keys.

3. **Remove the re-entrant path.** Have the callee return a value and let the caller do the follow-up, or split the flow into two transactions. *Trade-off:* two transactions cost two fees and aren't atomic.

4. **Make the callee callable.** Give each contract-type circuit a proof by reading or writing ledger state, and move witness calls into the caller, passing the value in as an argument. To reuse pure logic, import its module instead. Then redeploy the callee and point callers at the new address. *Trade-off:* a new address with empty state; whatever the old contract holds stays there, so move it out first. A value passed in from a witness must be disclosed (Remediation 5), so it becomes public.

5. **Disclose what reaches the call.** The compiler requires `disclose(...)` on a contract reference or argument derived from a witness or a circuit parameter. The value is then public on chain, so pass only what may be public.

## Confirm fixed

- The call that failed proves and submits, and the callee's state shows the change.
- With the same providers, every other circuit that calls a contract still binds.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- Every callee address is mapped to the build whose key hashes match the chain (Diagnose 2 and 3 pass) and the call still fails to bind.
- `failure.kind` is `ProviderThrew`, `UnreadableModule`, `MalformedVerifierKeyHash` or `IncompleteModule` (not reproduced here), or Diagnose 4 prints `ok`.
- A source in Key identifiers disagrees with its row and no step covers that.

Include the printed chain with `failure.kind`, the output of `compact compile --version` and `npm ls @midnightntwrk/midnight-js-contracts @midnight-ntwrk/compact-runtime` (compact-runtime keeps the older npm scope), and the addresses involved. Remove any seed, key or token first.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| Binding failures and their wording, in the runtime Midnight.js 6.0.0 installs | `npm:@midnight-ntwrk/compact-runtime@0.22.0/dist/module-resolution.js` | `could not be bound` `the circuit context carries no module provider` `the module provider has no binding for this address` `the resolved module does not implement the contract type` `in the resolved ` `the deployed contract has no operation for this circuit, or its operation carries no verifier key` `loading the resolved module rejected` `is not among the module's provable circuits, so it has no proof to match the call` |
| Midnight.js 6.0.0 installs compact-runtime 0.22.0 | `npm:@midnightntwrk/midnight-js-protocol@6.0.0/package.json` | `"@midnight-ntwrk/compact-runtime": "0.22.0"` |
| Re-entrancy and witness limits | `npm:@midnight-ntwrk/compact-runtime@0.22.0/dist/contract.js` | `re-entrant cross-contract calls are not yet supported` `calls to witnesses in non-root contracts are not yet supported` |
| How a DApp supplies callee modules | `npm:@midnightntwrk/midnight-js-bundled-contract-module-provider/README.md` | `contractModuleProvider: bundledContractModuleProvider(MODULES_BY_ADDRESS)` |
| The registry that finds callee keys | `npm:@midnightntwrk/midnight-js-node-zk-config-provider/dist/index.d.ts` | `declare const nodeZkConfigRegistry: (artifactRoot: string) => Promise<ZKConfigRegistry>;` |
| The missing-keys error | `npm:@midnightntwrk/midnight-js-types/dist/index.js` | `No ZK artifact bundle matches the deployed verifier key for contract` |
| The compiler refuses a pure circuit in a contract type | `github:LFDT-Minokawa/compact/compiler/lparser-to-lsrc.ss` | `a contract type cannot declare circuit ~a pure` |
| The compiler refuses an implementing circuit declared pure | `github:LFDT-Minokawa/compact/compiler/analysis-passes/infer-types.ss` | `contract implements failure` `a circuit declared in a contract type must have a proof` |
| The compiler asks for disclose on a call's reference and arguments | `github:LFDT-Minokawa/compact/compiler/analysis-passes/track-witness-data.ss` | `contract call contract reference` `contract call argument ~d` |
| `contract implements` skips the proof check | `github:LFDT-Minokawa/compact/doc/compact-reference.mdx` | `does not check that` |

## Reference material

- **Measurements:** the runs behind every **measured** claim (Preview and Preprod, November 2026, and a local network, December 2026) are in the pull request that added this runbook.
- **Language:** [Cross-contract calls](https://docs.midnight.network/compact/reference/compact-reference#cross-contract-calls) and contract types in the Compact reference.
- **Worked issue:** [servicedesk#298](https://github.com/midnightntwrk/servicedesk/issues/298), `contract implements` accepting callees that fail at run time.
