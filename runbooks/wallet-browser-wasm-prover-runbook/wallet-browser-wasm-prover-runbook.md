---
title: "Proving in the browser with WasmProver fails or never finishes"
when_to_use: "A browser app proves its own transactions with WasmProver from @midnightntwrk/wallet-sdk-prover-client, and proving fails, often behind the app's own error code such as PROOF_GENERATION_ERROR, or never finishes."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-12-15"
last_reviewed: "2026-12-22"
error_strings:
  - "Failed to prove transaction"
  - "has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource"
  - "KeyMaterialTransferError: Could not fetch https://srs.midnight.network/"
  - "but the ledger release declares"
  - "Cannot read properties of undefined (reading 'digest')"
  - "prove action timed out"
  - "Failed to construct 'Worker'"
  - "PROOF_GENERATION_ERROR"
review_when:
  - "srs.midnight.network starts sending Access-Control-Allow-Origin: Diagnose 2 and Remediation 1 no longer apply to the default host. This is measured, not sourced"
  - "servicedesk#393 closes: Root cause 5, Diagnose 5 and Remediation 4 may no longer apply"
  - "Preview or Preprod moves to a ledger after 9: Diagnose 4 names the v9 key provider"
---

# Runbook: Proving in the browser with WasmProver fails or never finishes

WasmProver proves inside the page with key material it downloads and checks itself. In a browser it fails for four setup reasons: a key host that blocks cross-origin reads, an insecure page, the wrong key files, or a key provider for the wrong ledger. Even with those fixed, the SDK's own worker doesn't start properly under Vite or webpack, so the app must supply it (Remediation 4).

Key identifiers holds each fact's source. A claim marked **measured**, **reported** or **not tested** has none, so trust it less.

## Symptom

This runbook applies only if the app has `WasmProver.create` or a wallet `provers` setting with `kind: 'wasm'`. Otherwise see Not this runbook.

| If you see | Go to |
|---|---|
| An app-level code such as `PROOF_GENERATION_ERROR` or `MIDNIGHT_OPERATION_FAILED_CHECK_LOCAL_DIAGNOSTICS`, `ClientError: Failed to prove transaction` with no detail, or a failure with no text at all | Diagnose 1 |
| `has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource` for any key host, or `KeyMaterialTransferError: Could not fetch https://srs.midnight.network/...: TypeError: Failed to fetch` | Diagnose 2 |
| `TypeError: Cannot read properties of undefined (reading 'digest')` | Diagnose 3 |
| `KeyMaterialIntegrityError: ... hashes to <hash>, but the ledger release declares <hash>`, or `KeyMaterialFetchError: ... answered 403` or `404` | Diagnose 4 |
| Proving never finishes, then `prove action timed out` about 10 minutes later | Diagnose 5 |
| Proving fails within a second: `'prove' returned an error: Error` with nothing after it, or `SecurityError: Failed to construct 'Worker'` | Diagnose 5 |

### Not this runbook

- **The app proves through a proof server, not in the page.** Its `HttpProverClient` raises the same `ClientError: Failed to prove transaction`. See the [proof server proving failures runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md).
- **Proving succeeds but the node rejects the transaction.** Check the key provider first (Diagnose 4). Otherwise a `1010` error goes to the [1010 runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).
- **The page hands proving to a browser wallet such as Lace.** Ask the wallet's support.

## Root cause

1. **Cross-origin key downloads.** The v9 key provider reads from `srs.midnight.network` unless you pass a `source`. That host sends no `Access-Control-Allow-Origin` header (**measured**), so a browser blocks the read. It retries four times, so the error took about 18 seconds (**measured**).
2. **Web Crypto.** Every file is checked against its declared SHA-256 with `crypto.subtle`. Browsers expose it only in a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts), such as `https://` or `http://localhost`.
3. **Integrity.** A file that does not hash to the declared value is refused. So is the app's HTML page served for a missing path (**measured** with Vite).
4. **Ledger generation.** Each ledger's circuits have their own key generation, and a node rejects a Dust spend proved with another's. `makeV9KeyMaterialProvider` reads generation 10, the ledger 9 keys. The provider serves only the wallet's own zswap and Dust circuits.
5. **The SDK's worker under a bundler ([servicedesk#393](https://github.com/midnightntwrk/servicedesk/issues/393)).** Two faults:
   - **Lost message.** The worker's WebAssembly loads asynchronously, so the page's request arrives before the worker listens and is dropped (**measured** on a Vite development server).
   - **Missing file.** The worker's URL is built from a variable, so a production build leaves the worker out (**measured** with Vite and webpack).

   Node is not affected (**measured**).

## Before you start

- **You need** the browser's developer tools and the app's code.
- **Safety.** Repeating a proof in the app's own flow can submit a real transaction, so use a test network. Never share a seed or wallet export.

## Diagnose

1. **What is the real error?** An app code such as `PROOF_GENERATION_ERROR` hides the cause. Where the app catches the proving error, log it with this:

   ```js
   const unwrap = (e) => { const out = []; let c = e; while (c && out.length < 8) { out.push(`${c.name ?? c.constructor?.name}: ${c.message ?? c}`); const f = c[Symbol.for('effect/Runtime/FiberFailure/Cause')]; c = f ? (f.error ?? f.defect) : c.cause; } return out.join('\n  caused by '); };
   console.log(unwrap(error));
   ```

   Remove it afterwards. Expect a specific error last, for example `caused by Error: 'prove' returned an error: ...KeyMaterialFetchError: https://.../zswap/10/output.prover answered 403 Forbidden`. Match the chain against the Symptom table, last line first. If proving just waits, go to Diagnose 5. If the chain ends at `Failed to prove transaction` with nothing after it, go to Stop and escalate.

2. **Does the page read keys from another origin?** Prove again and find the `.prover` requests in the Network tab. A CORS error means yes: go to Remediation 1. Otherwise go to Diagnose 3.

3. **Is the page a secure context?** In the console:

   ```js
   [window.isSecureContext, typeof crypto.subtle]
   ```

   `[false, 'undefined']`, usual for plain `http://` on a LAN address: go to Remediation 2. `[true, 'object']`: go to Diagnose 4. Anything else: go to Stop and escalate.

4. **Does the key folder serve the real files, for the right ledger?** Open one file the Network tab shows the provider requesting, for example `<your source>/zswap/10/output.prover`. Expect a binary download.
   - **An HTML page, a 403 or a 404** means the file is not where the provider looks. Go to Remediation 1 and check the folder layout.
   - **Paths with `/9/`**, or `makeV8KeyMaterialProvider` in the code, while the network runs ledger 9, mean the wrong generation. Preview runs ledger 9; the docs' [environments page](https://docs.midnight.network/relnotes/network) says which ledger each network runs. Go to Remediation 3.
   - **The real binary, but the hash still differs** means your copy is from another ledger release. Re-copy it (Remediation 1). If it still differs, go to Stop and escalate.

   If none of these applies, go to Diagnose 5.

5. **Does the SDK's worker start?** Prove again and find `proof-worker` in the Network tab. Go to Remediation 4 if any of these holds:
   - It loads, but `bls_midnight_2p<k>` is never requested and proving hangs.
   - It returns 404 or your app's HTML page.
   - It is never requested, and the error is `Failed to construct 'Worker'`.

   Otherwise run Diagnose 2 to 4. If they find nothing, go to Stop and escalate.

## Remediation

1. **Serve the key material from your own origin.** Download the files the provider requests from `https://srs.midnight.network/` with `curl` (CORS limits only browsers) into a folder your site serves, keeping the same paths, and pass that folder as the source. In a wallet's `provers` setting, use `v9: { kind: 'wasm', keyMaterialProvider }`:

   ```ts
   import { WasmProver } from '@midnightntwrk/wallet-sdk-prover-client/effect';
   const keyMaterialProvider = WasmProver.makeV9KeyMaterialProvider({ source: `${location.origin}/midnight-keys/` });
   ```

   The paths are `<circuit>/10/<name>.prover`, `.verifier` and `.bzkir` for each circuit, and `bls_midnight_2p<k>` for each parameter size. With Vite or webpack, do Remediation 4 too. Then run the flow until every key request returns a binary: a missing file shows as a 404, or as your app's HTML page with status 200. A one-output shielded transaction needed `zswap/10/output.*` and `bls_midnight_2p14`, about 9 MB (**measured**). A transfer that pays DUST also needs the spend and Dust spend circuits (**not tested**).

   *Trade-off:* you host the files and re-copy them for each ledger release.

2. **Serve the page from a secure context.** Use `https://`, or `http://localhost` for development. For another device, use an `https://` preview deployment.

   *Trade-off:* device testing needs a deployment.

3. **Use the key provider for the network's ledger.** On a ledger 9 network, create the prover with `makeV9KeyMaterialProvider`, not `makeV8KeyMaterialProvider`, and host its files (Remediation 1).

   *Trade-off:* the files change with each ledger.

4. **Supply the worker from your app.** Copy [proof-worker-shim.js](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/wallet-browser-wasm-prover-runbook/scripts/proof-worker-shim.js), [wallet-proof-worker.js](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/wallet-browser-wasm-prover-runbook/scripts/wallet-proof-worker.js) and [contract-proof-worker.js](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/wallet-browser-wasm-prover-runbook/scripts/contract-proof-worker.js) into one source folder. In both workers, make the `node_modules` path lead from the worker file to the `node_modules` that holds the SDK: from `packages/web/src/lib/prover/` to the repo root it starts `../../../../../node_modules/`. Make the shim the first import in your browser entry file. If the build can't resolve an import, as with pnpm, add `@midnightntwrk/wallet-sdk-prover-client`, `@midnightntwrk/zkir-v2` and `@midnightntwrk/zkir-v3` as direct dependencies, at the versions the SDK installed.

   With Vite, set `worker.format` to `'es'` and add your WebAssembly plugin, such as `vite-plugin-wasm`, to `worker.plugins`. With webpack, turn on `experiments.asyncWebAssembly`. Wallet circuits and a Compact 0.37 contract circuit proved this way in Vite and webpack builds (**measured**). Browser extensions are **not tested**.

   *Trade-off:* the workers import an internal SDK file, so an update can break them. Remove them once servicedesk#393 is fixed.

## Confirm fixed

- If it still fails, start again at Diagnose 1: causes can stack.
- The app gets a proven transaction the node accepts, with no `KeyMaterial` error in the unwrapped chain.
- In the Network tab, every key request goes to the page's own origin and returns a binary. A one-output shielded transaction took about 35 seconds in Chrome (**measured**).

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- The unwrapped chain ends at `Failed to prove transaction` with no cause, or names an error this runbook does not list.
- Diagnose 2 to 4 pass, but the Network tab doesn't match Diagnose 5, or Remediation 4 doesn't help.
- A fresh copy of the key file still hashes differently from what the package declares.
- A source in Key identifiers disagrees with its row and no step covers that. Say which row.

Include the unwrapped chain, the Diagnose 3 output, the key URLs and status codes, the browser version, the bundler and its WebAssembly plugin, and `npm ls @midnightntwrk/wallet-sdk-prover-client @midnightntwrk/ledger-v9`. Remove any seed, token or key first.

## Key identifiers

Each row names a public source and text it must contain. [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| The default key host | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `export const DefaultKeyMaterialSource = 'https://srs.midnight.network/';` |
| The v9 provider takes a `source` and falls back to the default host | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/WasmProver.js` | `export const makeV9KeyMaterialProvider = (config) => makeKeyMaterialProvider(V9KeyMaterial, { source: config?.source ?? DefaultKeyMaterialSource });` |
| Ledger 9 keys are generation 10 | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `generation: 10,` |
| The provider maps the wallet's own circuits | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `'midnight/dust/spend': 'dust/spend',` |
| The v8 provider reads generation 9 | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `generation: 9,` |
| A node rejects a proof made with another generation's keys | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/WasmProver.js` | `a node rejects a Dust spend proved with the other version's key material.` |
| Other circuits get no key material | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `onNone: () => Promise.resolve(undefined),` |
| Parameter files are named by size | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `bls_midnight_2p` |
| Every file is hashed with Web Crypto | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `globalThis.crypto.subtle.digest('SHA-256', bytes)` |
| A failed transfer is retried four times | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `Schedule.recurs(4)` |
| The transfer error text | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `Could not fetch ${url.href}: ${String(cause)}` |
| The integrity error text | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/KeyMaterial.js` | `hashes to ${actual}, but the ledger release declares ${expected}` |
| A proof server client raises the same error | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/HttpProverClient.js` | `new ClientError({ message: 'Failed to prove transaction', cause: error })` |
| Proving errors are wrapped with a cause | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/WasmProver.js` | `new ClientError({ message: 'Failed to prove transaction', cause: error })` |
| The 10-minute proving deadline | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/WasmProver.js` | `const MAX_TIME_TO_PROCESS = 10 * 60 * 1000;` |
| The timeout error text | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/WasmProver.js` | `action timed out` |
| The worker's URL is built from a variable | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/effect/WasmProver.js` | ``new Worker(new URL(`../../dist/proof-worker.js`, currentFile), { type: 'module' })`` |
| The worker registers its listener only after its runtime loads | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/proof-worker.js` | `serveProofs({ check, prove });` |
| The lost first message is not fixed yet | `issue:midnightntwrk/servicedesk#393` | `open` |
| Preview runs ledger 9 | `github:midnightntwrk/midnight-docs/docs/relnotes/network.mdx` | `Preview runs ledger 9.` |

## Reference material

- **Original report:** a Preview transfer failing with `PROOF_GENERATION_ERROR`, Midnight Discord #dev-chat, 4 December 2026 (**reported**).
- **Related, fixed:** [midnight-wallet#914](https://github.com/midnightntwrk/midnight-wallet/issues/914) (contract circuits from compactc 0.36 and later need the ZKIR v3 worker that 2.0.1 added) and [midnight-wallet#767](https://github.com/midnightntwrk/midnight-wallet/issues/767) (outdated Dust spend keys).
