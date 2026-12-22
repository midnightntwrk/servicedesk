---
title: "Proving in the browser with WasmProver fails or never finishes"
when_to_use: "A browser app proves its own transactions with WasmProver from @midnightntwrk/wallet-sdk-prover-client, and proving fails, often behind the app's own error code such as PROOF_GENERATION_ERROR, or never finishes."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-12-15"
last_reviewed: "2026-12-17"
error_strings:
  - "Failed to prove transaction"
  - "has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource"
  - "KeyMaterialTransferError: Could not fetch https://srs.midnight.network/"
  - "but the ledger release declares"
  - "Cannot read properties of undefined (reading 'digest')"
  - "prove action timed out"
  - "PROOF_GENERATION_ERROR"
review_when:
  - "srs.midnight.network starts sending Access-Control-Allow-Origin: Diagnose 2 and Remediation 1 no longer apply to the default host. This is measured, not sourced"
  - "servicedesk#393 closes: Root cause 5 and Diagnose 5 may no longer apply"
  - "Preview or Preprod moves to a ledger after 9: Diagnose 4 names the v9 key provider"
---

# Runbook: Proving in the browser with WasmProver fails or never finishes

WasmProver proves inside the page with key material it downloads and checks itself. In a browser it fails for four setup reasons: the default key host blocks cross-origin reads, the page is not a secure context, the key folder serves the wrong files, or the key provider is for the wrong ledger. Under some bundlers it also waits 10 minutes and times out with a correct setup. If the app's code never calls `WasmProver.create`, see Not this runbook. Otherwise unwrap the error first, unless proving just hangs.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported** or **not tested** has none, so trust it less.

## Symptom

| If you see | Go to |
|---|---|
| An app-level code such as `PROOF_GENERATION_ERROR` or `MIDNIGHT_OPERATION_FAILED_CHECK_LOCAL_DIAGNOSTICS`, `ClientError: Failed to prove transaction` with no detail, or a failure with no text at all | Diagnose 1 |
| `has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource` for `srs.midnight.network`, or `KeyMaterialTransferError: Could not fetch https://srs.midnight.network/...: TypeError: Failed to fetch` | Diagnose 2 |
| `TypeError: Cannot read properties of undefined (reading 'digest')` | Diagnose 3 |
| `KeyMaterialIntegrityError: ... hashes to <hash>, but the ledger release declares <hash>`, or `KeyMaterialFetchError: ... answered 403` or `404` | Diagnose 4 |
| Proving never finishes, then `prove action timed out` about 10 minutes later | Diagnose 5 |

### Not this runbook

If the app's code never calls `WasmProver.create`, this runbook does not apply:

- **The app proves through a proof server, not in the page.** Its `HttpProverClient` raises the same `ClientError: Failed to prove transaction`. See the [proof server proving failures runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md).
- **Proving succeeds but the node rejects the transaction.** That is a submission failure, not a proving one. A `1010` error goes to the [1010 runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).
- **The page hands proving to a browser wallet such as Lace.** Ask the wallet's support.

## Root cause

1. **Cross-origin key downloads.** The v9 key provider reads from `srs.midnight.network` unless you pass a `source`. That host sends no `Access-Control-Allow-Origin` header (**measured**), so a page on another origin cannot read the files. It retries a failed transfer four times, so the error took about 18 seconds (**measured**).
2. **Web Crypto.** Every file is checked against its declared SHA-256 with `crypto.subtle`. Browsers expose it only in a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts), such as `https://` or `http://localhost`. A LAN `http://` page got the `digest` error within a second (**measured**).
3. **Integrity.** A file that does not hash to the declared value is refused. A missing path answered with the app's HTML page and status 200 fails this check (**measured** with Vite).
4. **Ledger generation.** Each ledger's circuits have their own key generation, and a node rejects a Dust spend proved with another's. `makeV9KeyMaterialProvider` reads generation 10, the ledger 9 keys. The provider serves the wallet's own zswap and Dust circuits and returns nothing for any other circuit.
5. **A lost first message ([servicedesk#393](https://github.com/midnightntwrk/servicedesk/issues/393)).** The page downloads the circuit files, starts the worker and posts the request at once; the worker would then ask the page for `bls_midnight_2p<k>`. When the bundler makes the worker's WebAssembly import asynchronous, as Vite with `vite-plugin-wasm` does (**measured**; other bundlers **not tested**), the request arrives before the worker listens and is dropped, so nothing happens until the 10-minute timeout. Node is not affected (**measured**).

## Before you start

- **You need** the browser's developer tools on the failing page, and the app's code or someone who can change it.
- **Safety.** Diagnose only reads the console, the Network tab and files your site serves. Remediation changes the app's code or hosting. Nothing signs or submits a transaction. Do not paste a seed or a wallet export into an issue or a chat.

## Diagnose

1. **What is the real error?** An app code such as `PROOF_GENERATION_ERROR` comes from the app's own wrapper and hides the cause. In the app's source, where it catches the proving error, log the error with this (in a local build if production code is minified):

   ```js
   const unwrap = (e) => { const out = []; let c = e; while (c && out.length < 8) { out.push(`${c.name ?? c.constructor?.name}: ${c.message ?? c}`); const f = c[Symbol.for('effect/Runtime/FiberFailure/Cause')]; c = f ? (f.error ?? f.defect) : c.cause; } return out.join('\n  caused by '); };
   console.log(unwrap(error));
   ```

   It follows Effect failures and plain `cause` chains; tested with Effect 3.22 (**measured**). Remove the logging afterwards. Expect a chain that ends in a specific error, for example `caused by Error: 'prove' returned an error: ...KeyMaterialFetchError: https://.../zswap/10/output.prover answered 403 Forbidden`. Match the last line against the Symptom table and go to the step it names. If nothing fails and proving just waits, go to Diagnose 5. If the chain ends at `Failed to prove transaction` with nothing after it, go to Stop and escalate.

2. **Does the page read keys from `srs.midnight.network`?** In the Network tab, filter on `srs.midnight.network` and run the proof again. A blocked request with a CORS error in the console means the key provider uses the default host. Go to Remediation 1. Otherwise go to Diagnose 3.

3. **Is the page a secure context?** In the console:

   ```js
   [window.isSecureContext, typeof crypto.subtle]
   ```

   Expect `[true, 'object']`. `[false, 'undefined']` means the page is not a secure context, usually plain `http://` on a LAN address. Go to Remediation 2. `[true, 'object']` rules this out: go to Diagnose 4. Any other output: go to Stop and escalate.

4. **Does the key folder serve the real files, for the right ledger?** Open one file the Network tab shows the provider requesting, for example `<your source>/zswap/10/output.prover`. Expect a binary download, not an HTML page. Then check:
   - **An HTML page, a 403 or a 404** means the file is not where the provider looks. Go to Remediation 1 and check the folder layout.
   - **Paths with `/9/`**, or `makeV8KeyMaterialProvider` in the code, while the network runs ledger 9, mean the wrong generation. Preview runs ledger 9; the docs' [environments page](https://docs.midnight.network/relnotes/network) says which ledger each network runs. Go to Remediation 3.
   - **The real binary, but the hash still differs** means your copy comes from another ledger release than your installed package declares. Re-copy it (Remediation 1). If a fresh copy still differs, go to Stop and escalate.

   If all three pass, go to Diagnose 5.

5. **Does the worker ever start proving?** Run Diagnose 2 to 4 first. If they pass and nothing happens for minutes, look at the Network tab: the circuit files and `proof-worker.js` load, but `bls_midnight_2p<k>` is never requested (**measured**). That matches Root cause 5. No supported workaround exists yet: add your bundler, its WebAssembly plugin and your package versions to [servicedesk#393](https://github.com/midnightntwrk/servicedesk/issues/393).

## Remediation

1. **Serve the key material from your own origin.** Download the files the provider requests from `https://srs.midnight.network/` with `curl` (CORS limits only browsers) into a folder your site serves, keeping the same paths, and pass that folder as the source:

   ```ts
   import { WasmProver } from '@midnightntwrk/wallet-sdk-prover-client/effect';
   const keyMaterialProvider = WasmProver.makeV9KeyMaterialProvider({ source: 'https://your-site.example/midnight-keys/' });
   ```

   The paths are `<circuit>/10/<name>.prover`, `.verifier` and `.bzkir` for each circuit, and `bls_midnight_2p<k>` for each parameter size. Run the flow once: each missing file shows as a failed request with its path. A one-output shielded transaction needed `zswap/10/output.*` and `bls_midnight_2p14`, about 9 MB (**measured**). A transfer that spends coins and pays DUST needs the spend and Dust spend circuits too (**not tested**). Make sure a missing file returns 404, not your app's HTML page.

   *Trade-off:* you host and update the files. Re-copy them when the installed package moves to a new ledger release.

2. **Serve the page from a secure context.** Use `https://`, or `http://localhost` for development. To test from a phone or another device, use a preview deployment on `https://` rather than installing a development certificate on it.

   *Trade-off:* device testing needs a deployment.

3. **Use the key provider for the network's ledger.** On a ledger 9 network, create the prover with `makeV9KeyMaterialProvider`, not `makeV8KeyMaterialProvider`.

   *Trade-off:* the key files change with each ledger.

## Confirm fixed

- If it still fails, start again at Diagnose 1: a page can have more than one cause.
- The proof resolves and the app gets a proven transaction, with no `KeyMaterial` error in the unwrapped chain.
- In the Network tab, every key request goes to your own origin and returns 200.
- A one-output shielded transaction proved in about 35 seconds in headless Chrome (**measured**).

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- The unwrapped chain ends at `Failed to prove transaction` with no cause, or names an error this runbook does not list.
- Proving waits about 10 minutes while Diagnose 2 to 4 pass, but the Network tab does not match Diagnose 5. If it does, comment on [servicedesk#393](https://github.com/midnightntwrk/servicedesk/issues/393) instead.
- A fresh copy of the key file still hashes differently from what the package declares.
- A source in Key identifiers disagrees with its row and no step covers that. Say which row.

Include the unwrapped chain, the Diagnose 3 output, the key URLs and status codes, the browser version, the bundler and its WebAssembly plugin, and `npm ls @midnightntwrk/wallet-sdk-prover-client @midnightntwrk/ledger-v9`. Remove any seed, token or private key first.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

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
| The worker registers its listener only after its runtime loads | `npm:@midnightntwrk/wallet-sdk-prover-client/dist/proof-worker.js` | `serveProofs({ check, prove });` |
| The lost first message is not fixed yet | `issue:midnightntwrk/servicedesk#393` | `open` |
| Preview runs ledger 9 | `github:midnightntwrk/midnight-docs/docs/relnotes/network.mdx` | `Preview runs ledger 9.` |

## Reference material

- **Original report:** a Preview transfer failing with `PROOF_GENERATION_ERROR`, Midnight Discord #dev-chat, 4 December 2026 (**reported**).
- **Related, fixed:** [midnight-wallet#914](https://github.com/midnightntwrk/midnight-wallet/issues/914) (contract circuits from compactc 0.36 and later need the ZKIR v3 worker that 2.0.1 added) and [midnight-wallet#767](https://github.com/midnightntwrk/midnight-wallet/issues/767) (outdated Dust spend keys).
