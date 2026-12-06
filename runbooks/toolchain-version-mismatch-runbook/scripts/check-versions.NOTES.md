# Notes: `check-versions.mjs`

What the script checks, how each symptom in the
[version-mismatch runbook](../toolchain-version-mismatch-runbook.md) was reproduced, and how the
script was tested. **The user runs it** against their own DApp repo.

## What the script checks

| Row | Source | `MISMATCH` when |
|---|---|---|
| Compact devtools | `compact --version` | never (`DIFFERS` only) |
| Compact compiler (default) | `compact compile --version` | never: `WARN`, because a build can pin `+<version>`; the compiled-contract rows decide |
| Compact runtime | every physical copy, plus the copies the project root, the contract and midnight-js resolve | a **loaded** copy fails the runtime's own version rule against the matrix runtime (the note says when midnight-js loads a copy its protocol doesn't declare: an override forced it); other copies are `WARN`. Not counted: midnight-js 5 and 6's `compact-runtime-ledger8` copy, a ledger 8 contract's own 0.16 on a ledger 9 network (the pre-fork call setup), midnight-js's own ledger 9 copy on a ledger 8 network (`WARN`), and copies of the previous ledger 9 set (`WARN`, below) |
| On-chain runtime (v3 on ledger 8, v4 on ledger 9) | every copy of the package the matrix names for the network (`versions.<network>.npmPackage`); v4 under both scopes | never: `DIFFERS` if not the matrix version |
| On-chain runtime (the other one) | v3 on a ledger 9 network, v4 on a ledger 8 network | never: `INFO` on ledger 9 (midnight-js 5 carries v3), `WARN` on ledger 8 |
| Compact JS, Platform JS, Midnight.js, testkit-js, DApp Connector API, Wallet SDK | every physical copy, both scopes | never (`DIFFERS` only; Midnight.js is `WARN` when it is the previous ledger 9 set) |
| Wallet SDK via testkit-js | testkit-js installed with wallet-sdk 1.1.0 | never: `INFO` |
| midnight-js-* packages, Wallet SDK scopes | all copies | never: `WARN` |
| wallet-sdk-utilities | utilities resolved from each `wallet-sdk-facade` 4.1.0 | it resolves to 1.2.0 |
| Ledger (ledger-v8) | every physical copy | never: `INFO`, or `WARN` for several versions |
| Compiled contract wants runtime | `checkRuntimeVersion(…)` in `<out>/contract/index.js` (any quote style) | the matrix runtime wouldn't satisfy it, unless it is a ledger 8 build (pre-fork calls) or the previous ledger 9 set's (`WARN` for both) |
| midnight-js places the build | the `compact-runtime` and `compact-runtime-ledger8` versions each installed `midnight-js-protocol` declares in its `package.json` | the build's runtime minor is in neither (`EraMismatchError` `unknown-artifact-runtime-version`); `INFO` when it is placed on another era than the network's |
| Runtime the contract loads | the copy Node resolves from `<out>/contract` | none, or one that fails the runtime's rule |
| Contract and midnight-js share the on-chain runtime | the on-chain runtime each side's `compact-runtime` depends on, resolved from it | different directories (different copies or different packages) |
| ZKIR format | header of `<out>/zkir/*.bzkir` | `ir-source[v3…]` on a ledger 8 network; on a ledger 9 network v3 is expected and v2 is `DIFFERS`; `SKIP` when there's no `.bzkir` (a `--skip-zk` build) |
| Proof server | `GET <url>/version` | the circuits are ZKIR v3 and the proof server is before 9.0.0; otherwise `DIFFERS` if not the matrix version |
| Node build, Node ledger | RPC `system_version`, `midnight_ledgerVersion` (both formats, `=8.1.2` and `crate-ledger-9.1.0.1`) | never: `WARN` if the node's ledger era isn't the `--network` set's, or a ledger-v8 copy differs in minor version |

The runtime's own version rule is copied from `compact-runtime` `dist/version.js`: same major;
while the major is 0, the same minor; a patch at least as new; prerelease suffixes ignored.

Package discovery walks `<project>/node_modules`, follows symlinks to their real directories
(npm and pnpm workspaces, `file:` links), and reads pnpm's `.pnpm` and Yarn's `.store`. Each real
directory is counted once. Copies outside every `node_modules` (a contract package that isn't
linked in) are only found through `--compiled`. Yarn Plug'n'Play is detected and skipped.

Each expected version comes from the network entry's `version` field, or, in matrix copies from
before midnight-docs `f0d3fdc` (2026-10-09), from the version at the end of its `tag`.

If the matrix has no `Compact toolchain` or `Compact runtime` entry for the network, the script
stops with exit 1 rather than compare against nothing. The same goes for a `--project` with no
`node_modules` (unless it's Yarn Plug'n'Play): every package check depends on it, so carrying on
would print a false clean result. Empty argument values are rejected. Unreadable files and
directories become `WARN` rows; they never turn into a `MISMATCH` or a crash.

## Verified before hand-off (2026-10-05)

Machine: macOS x86_64, Node 20.19.1 (Node 24.20.0 for the local network), Docker 28.0.4.
Contract: a one-circuit counter (`export circuit increment(): [] { round.increment(1); }`).

### Reproductions

1. **Runtime check.** Compiled with 0.31.1, 0.34.0 and 0.35.0 and imported with runtimes 0.16.0,
   0.19.0 and 0.20.0. Each compiler loaded only with its own runtime (0.16.0, 0.19.0, 0.20.0);
   every other pair threw `CompactError: Version mismatch: compiled code expects X, runtime is Y`
   at import.
2. **Through midnight-js 4.1.1.** A harness called `createUnprovenDeployTxFromVerifierKeys` with a
   real `NodeZkConfigProvider` (offline: no proof, no signing, no submit).

   | Layout | Result |
   |---|---|
   | One runtime, 0.31.1 contract | OK |
   | Contract package with its own `compact-runtime` 0.16.0 and its own `onchain-runtime-v3` 3.1.2 | `Error: Unexpected error: Error: expected instance of ContractMaintenanceAuthority` |
   | Own `compact-runtime` 0.16.0, sharing midnight-js's `onchain-runtime-v3` | OK |
   | Own `compact-runtime` 0.16.0 and own `onchain-runtime-v3` 3.0.0 (same version as midnight-js's) | `expected instance of ContractMaintenanceAuthority` |
   | 0.34.0 contract with its own runtime 0.19.0 (on `onchain-runtime-v4` 4.0.0-rc) | `ContractConfigurationError: Failed to configure constructor context with coin public key`, cause `TypeError: Cannot read properties of undefined (reading 'coinPublicKey')` |
   | 0.35.0 contract after an unpinned `npm i @midnight-ntwrk/compact-runtime` (0.20.0) | the same `coinPublicKey` error |
   | 0.31.1 contract in that same project | `Version mismatch: compiled code expects 0.16.0, runtime is 0.20.0` |
   | The matrix set (midnight-js 4.1.1 + `compact-runtime` 0.16.0 + wallet-sdk 1.2.0), with two `onchain-runtime-v3` copies (3.0.0 and 3.1.2) | OK |

   So the copy that has to be shared is `onchain-runtime-v3`, not `compact-runtime`.
3. **Wallet SDK.** `wallet-sdk-facade@4.1.0` loads with `wallet-sdk-utilities` 1.2.1 (today's
   fresh install). With utilities forced to 1.2.0 through npm `overrides`: `SyntaxError: The
   requested module '@midnight-ntwrk/wallet-sdk-utilities' does not provide an export named
   'Clock'`.
4. **Proof server 8.1.0** (`midnightntwrk/proof-server:8.1.0`, local). `GET /version` → `8.1.0`.
   `POST /k` with each compiler's normal `.bzkir` (`ir-source[v2]`): `5`, HTTP 200. With
   `--feature-zkir-v3`, from 0.31.1 (`ir-source[v3]`) and from 0.34.0 (`ir-source[v3-generic]`):
   `Unsupported ZKIR version`, HTTP 400. The `.zkir` JSON instead of `.bzkir`: the same 400. Not run
   through midnight-js: from source, `/check` and `/prove` wrap the same error as `bad input`, and
   midnight-js reports `Failed Proof Server response: url="…", code="400", status="Bad Request"`.
5. **Ledger vs node** (`midnight-local-dev` 902561d, headless funding: a real NIGHT transfer and a
   DUST registration per run).

   | Node image (reported build) | Node ledger | Client ledger | Result |
   |---|---|---|---|
   | `1.0.0` (`1.0.0-8af7d08a`) | 8.1.0 | 8.1.0 | both accepted |
   | `1.0.0` | 8.1.0 | 8.1.3 (npm `overrides`) | both accepted |
   | `1.0.400` (`1.0.400-87c0fbdb`) | 8.1.3 | 8.1.0 | both accepted |

   The live networks reported `1.0.400-c338b9ac` and ledger `8.1.2` on the same day, so that
   image was a different build from what the networks run.

**Not reproduced:** `servicedesk#54`'s `1010 … Custom error: 168`. An 8.0.x client against an
8.1.x node was not tested: the only 8.0.x setup at hand (`midnight-local-dev` 8db3b06) also
changes the node, indexer and wallet SDK generation, so a failure couldn't be pinned on the
ledger. Contract deploy and call transactions were not submitted on the local network.

### Script test runs

On Node 20.19.1 unless noted. "Compiler WARN" appears in every run on this machine (its default
compiler is 0.34.0) and is left out below.

| Project | Expected | Exit | Flagged |
|---|---|---|---|
| Matrix set, no `--compiled` | no mismatch | 0 | on-chain runtime 2 copies, `DIFFERS` |
| 0.31.1 contract + runtime 0.16.0 | no mismatch | 0 | — |
| 0.34.0 contract + runtime 0.16.0 | mismatch | 2 | contract wants 0.19.0; contract loads 0.16.0 |
| Contract package with its own runtime and on-chain runtime | mismatch | 2 | on-chain runtime not shared |
| Own runtime, shared on-chain runtime | no mismatch | 0 | — |
| Own runtime and own on-chain runtime, same versions | mismatch | 2 | on-chain runtime not shared |
| 0.34.0 contract with its own runtime 0.19.0 | mismatch | 2 | loaded runtime 0.19.0; contract wants 0.19.0 |
| Unpinned `compact-runtime`, no `--compiled` | mismatch | 2 | loaded runtime 0.20.0 |
| 0.35.0 contract, unpinned runtime | mismatch | 2 | loaded runtime; contract wants 0.20.0; v3 vs v4 on-chain runtime |
| facade 4.1.0 + utilities 1.2.0 | mismatch | 2 | `wallet-sdk-utilities` |
| facade 4.1.0, fresh install | no mismatch | 0 | — |
| ZKIR v3 output | mismatch | 2 | ZKIR format v3 |
| Real pnpm install, healthy / with `compact-runtime@latest` | 0 / mismatch | 0 / 2 | — / loaded runtime 0.20.0 |
| Real pnpm workspace (root and member) | no mismatch | 0 | unused 0.20.0 copy `WARN` |
| Real Yarn classic | no mismatch | 0 | two ledger versions `WARN` |
| Real Yarn Plug'n'Play | no verdict | 0 | packages `SKIP` |
| Real Yarn `nodeLinker: pnpm` with 0.20.0 and 0.16.0 | mismatch | 2 | loaded runtime 0.20.0 |
| Real npm workspaces (two layouts) | per layout | 2 / 0 | loaded 0.20.0 / unused 0.20.0 `WARN` |
| `npm link`ed runtime 0.20.0 | mismatch | 2 | loaded runtime 0.20.0 |
| `--compiled` through a symlink, or with different letter case | no mismatch | 0 | — |
| Runtime 0.16.1, or 0.16.0-rc.0, for a 0.16.0 contract | no mismatch | 0 | — |
| Runtime pin in double quotes | checked | 0 | pin found |
| Unreadable `index.js`, `.bzkir`, scope folder, `node_modules`; `.bzkir` that is a folder | no crash | 0 | `WARN` rows |
| Wrong runtime plus an unreadable `.bzkir` | mismatch | 2 | mismatches kept, `.bzkir` `WARN` |
| Unrelated tool nesting runtime 0.20.0 | no mismatch | 0 | unused copy `WARN` |
| Matrix with `Compact runtime` renamed, missing for the network, no components, `null` | could not run | 1 | one message |
| Live proof server 8.1.0 + live preprod RPC | no mismatch | 0 | node `1.0.400-c338b9ac`, ledger 8.1.2 |
| Proof server not running | no mismatch | 0 | proof server `WARN` |
| No `--network`, bad `--network`, missing or file `--project`, missing `--compiled`, unknown flag, flag without value, empty value (`--compiled ""`, `--rpc ""`), bad URL, unreadable `--matrix` | could not run | 1 | message (plus the usage line where useful) |
| Run from a directory with no `node_modules`, without `--project` | could not run | 1 | "pass --project" |
| Unreadable `zkir/` directory on a 0.34.0 contract | mismatch | 2 | both real mismatches kept, unreadable path `WARN` |
| `--skip-zk` build | no mismatch | 0 | ZKIR `SKIP` |
| 0.31.1 contract with an unpinned runtime 0.20.0 | mismatch | 2 | loaded runtime; contract loads 0.20.0; v4 vs v3 on-chain runtime (fix text names the unpinned install) |
| Stub RPC answering `result: null`, or a `null` body | no mismatch | 0 | node `WARN` bad response |
| Stub proof server answering 200 with HTML | no mismatch | 0 | proof server `WARN` no version |
| `--matrix <local file>` | works offline | 0 | — |
| `BLOCKFROST_PROJECT_ID` set, Blockfrost refusing | no key in output | 0 | node `WARN` HTTP 403 |

The Blockfrost success path (a valid token) was not tested. In review on #237, the script and the
facts were re-checked independently on Linux with Node 24.16.0.

## Re-checked 2026-11-04 (toolchain 0.36.0, `compact-runtime` 0.21.0)

Toolchain 0.36.0 was released on 2026-11-04 and `compact-runtime` 0.21.0 became npm `latest` on
2026-11-03. Machine: macOS x86_64, Node 24.20.0, Docker 28.0.4. Same one-circuit counter.

1. **The script could not run against the live matrix.** midnight-docs `f0d3fdc` (2026-10-09)
   moved each version into a `version` field and set most `tag`s to `null` (the toolchain's became
   `compactc-v0.31.1`). The script read only `tag`, so every run since then stopped with exit 1:
   `the support matrix has no 'Compact runtime' version for preprod`. It now reads `version` and
   falls back to `tag`; runs against the live matrix and against the 2026-10-01 copy
   (`a7a9cfe`) give the same expected versions.
2. **Runtime check.** Compiled with 0.31.1, 0.35.0 and 0.36.0 (`checkRuntimeVersion('0.16.0')`,
   `('0.20.0')`, `('0.21.0')`) and imported with runtimes 0.16.0, 0.20.0 and 0.21.0. Each loaded
   only with its own runtime; the other six pairs threw `CompactError: Version mismatch: compiled
   code expects X, runtime is Y`, including `expects 0.16.0, runtime is 0.21.0` for 0.31.1.
3. **Through midnight-js 4.1.1** (the same offline `createUnprovenDeployTxFromVerifierKeys`
   harness). A 0.31.1 contract with the stack's own runtime: OK. After an unpinned
   `npm i @midnight-ntwrk/compact-runtime` (0.21.0, on `@midnightntwrk/onchain-runtime-v4`
   4.0.0-rc.5): a 0.36.0 contract gives `ContractConfigurationError: Failed to configure
   constructor context with coin public key`, cause `TypeError: Cannot read properties of undefined
   (reading 'coinPublicKey')`; a 0.31.1 contract gives `Version mismatch: compiled code expects
   0.16.0, runtime is 0.21.0`.
4. **ZKIR.** 0.36.0 writes `midnight:ir-source[v3-generic]` with no flag (0.31.1 and 0.35.0 still
   write `[v2]`). `compact compile +0.36.0 --feature-zkir-v3 …` prints only the `Usage: compactc.bin
   …` line and exits 1. Proof server 8.1.3 (`midnightntwrk/proof-server:8.1.3`, the matrix
   version now): `POST /k` with the 0.31.1 `.bzkir` → `5`, HTTP 200; with the 0.36.0 `.bzkir` →
   `Unsupported ZKIR version`, HTTP 400.
5. **Script runs** (preprod unless noted):

   | Project | Expected | Exit | Flagged |
   |---|---|---|---|
   | Empty `node_modules`, live matrix (before the fix) | could not run | 1 | no `Compact runtime` version |
   | Empty `node_modules`, live matrix / 2026-10-01 matrix | no mismatch | 0 / 0 | compiler `WARN` |
   | 0.36.0 contract, unpinned runtime 0.21.0 | mismatch | 2 | loaded runtime 0.21.0; contract wants 0.21.0; v4 vs v3 on-chain runtime; ZKIR v3 |
   | 0.31.1 contract, unpinned runtime 0.21.0 | mismatch | 2 | loaded runtime; contract loads 0.21.0; v4 vs v3 on-chain runtime |
   | 0.31.1 contract, no runtime added (preprod and preview) | no mismatch | 0 | — |
   | 0.31.1 contract with `--feature-zkir-v3`, mainnet / 2026-10-01 matrix | mismatch | 2 | ZKIR v3; the fix names proof server 8.1.3 / 8.1.0 |
   | Matrix with the runtime's `version` removed | could not run | 1 | no `Compact runtime` version |

   The ZKIR row's note and fix now say that 0.36 writes v3 without a flag, take the proof server
   version from the matrix, and point at `compact compile +<matrix compiler>`.

Not re-run: the wallet SDK, ledger-vs-node and package-manager layouts above. Nothing they depend
on changed in the matrix or on npm `latest`.

### npm `latest` moved again (2026-11-06)

midnight-js 5.0.0, compact-js 3.0.0, testkit-js 5.0.0, wallet SDK 2.0.0 (both scopes) and
`wallet-sdk-facade` 5.0.0 became npm `latest` on 2026-11-05 and 2026-11-06; `onchain-runtime-v4`
4.0.0 on 2026-11-04. midnight-js 5.0.0 pins `compact-runtime` 0.21.0 and 0.16.0 (as
`compact-runtime-ledger8`), `ledger-v8` 8.1.3 and `ledger-v9` 1.0.0, and its deploy functions take
a `MidnightConfig` and have separate ledger 8 and ledger 9 overloads. The support matrix still
lists midnight-js 4.1.1 and wallet SDK 1.2.0. The runbook's table and wording were updated; none of
the reproductions above were re-run on 5.0.0.

## Re-verify when versions move

- The matrix: component names (`Compact runtime`, `Compact toolchain`, …) and the `version`
  field (or, in older copies, the `tag` format `toolchain-0.31.1`) are what the script looks up.
- Which runtime each compiler pins (`checkRuntimeVersion` in the compiled `contract/index.js`),
  and which on-chain runtime package each `compact-runtime` depends on.
- What midnight-js pins: `compact-runtime`, `compact-js`, `onchain-runtime-v3`, `ledger-v8`
  (`npm view @midnightntwrk/midnight-js-protocol@<v> dependencies`). What an installed midnight-js
  accepts is read from those declared pins, so a new midnight-js needs no script change; but the
  network's era comes from the matrix runtime through `RUNTIME_ERA` (0.16, 0.21, 0.22), so a new
  runtime minor in the matrix needs an entry there, or the script exits 1 on every network.
- `wallet-sdk-facade` / `wallet-sdk-utilities` pairing, which scope's `latest` is current, and
  what testkit-js pins.
- The proof server's ZKIR support (`POST /k` with a `.bzkir` from the new compiler), and the 9.0.0
  floor the `Proof server` row uses for ZKIR v3.
- The upstream issues linked in the runbook.

## Ledger 9 fork rework (2026-11-07)

The matrix at midnight-docs `f52df4d3f8` lists two sets: Mainnet and Preview on ledger 9 (Compact
0.36.0, runtime 0.21.0, compact-js 3.0.0, on-chain runtime `@midnightntwrk/onchain-runtime-v4`
4.0.0, midnight-js 5.0.0, testkit-js 5.0.0, wallet SDK `@midnightntwrk/wallet-sdk` 2.0.0, DApp
Connector API 4.1.0, proof server 9.0.0, node 2.1.101, indexer 4.4.101) and Preprod on ledger 8
(0.31.1, 0.16.0, 2.5.1, v3 3.0.0, 4.1.1, 4.1.1, 1.2.0, 4.0.1, 8.1.3, node 1.0.400, indexer 4.3.302).
Live RPC the same day: Mainnet and Preview `2.1.101-913ec011`, `midnight_ledgerVersion`
`1.0.1 (tag: crate-ledger-9.1.0.1, …)`; Preprod `1.0.400-c338b9ac`, `=8.1.2`.

**Projects.** A counter (`round.increment(1)`) compiled with 0.31.1, 0.35.0 and 0.36.0
(`checkRuntimeVersion` 0.16.0, 0.20.0, 0.21.0; `.bzkir` `[v2]`, `[v2]`, `[v3-generic]`; 0.35.0 and
0.36.0 write `compiler/contract-manifest.json`, 0.31.1 doesn't). Two npm projects, exact versions,
`--ignore-scripts`: midnight-js 5.0.0 (contracts, types, protocol, indexer, node-zk-config, http
proof, level private state) with compact-runtime 0.21.0; and the same packages at 4.1.1 with
0.16.0. The 5.0.0 install has compact-runtime 0.21.0, `compact-runtime-ledger8` (0.16.0),
`@midnightntwrk/onchain-runtime-v4` 4.0.0, `@midnight-ntwrk/onchain-runtime-v3` 3.1.2,
`@midnightntwrk/ledger-v8` 8.1.3 and `@midnightntwrk/ledger-v9` 1.0.0.

**The script before the rework**, on the correct Mainnet project (5.0.0 + 0.36.0 build): exit 2.
It compared the v3 on-chain runtime with the matrix's 4.0.0 (`DIFFERS`), called v4 "not used by
networks", counted `compact-runtime-ledger8` as a stray copy, expected ZKIR v2 (`MISMATCH`, "proof
server 9.0.0 rejects them") and read the node's ledger as `1.0.1`.

**After**, each with the matrix copy above:

| Project, build, `--network` | Result |
|---|---|
| 5.0.0, 0.36.0, mainnet (`--rpc` Mainnet) | exit 0; node ledger 9.1.0 OK |
| 4.1.1, 0.31.1, preprod (`--rpc` Preprod) | exit 0; node ledger 8.1.2 OK |
| 5.0.0, 0.31.1, mainnet | exit 2: contract wants 0.16.0 (fix names `ledger8-deploy-on-ledger9-network`), loads 0.21.0; ZKIR v2 `DIFFERS` |
| 5.0.0, 0.35.0, mainnet | exit 2: wants 0.20.0 (fix names `unknown-artifact-runtime-version`) |
| 5.0.0, 0.36.0, preprod | exit 2: runtime 0.21.0 loaded, wants 0.21.0 (`ledger9-artifact-on-ledger8-network`), ZKIR v3 for proof server 8.1.3; v4 `WARN` |
| 4.1.1, 0.36.0, preprod | exit 2: wants 0.21.0, loads 0.16.0, ZKIR v3 |
| 5.0.0, 0.36.0, mainnet, `--rpc` Preprod | exit 0 with a `WARN`: node runs ledger 8.1.2, the mainnet set is ledger 9 |

**midnight-js 5 errors, live networks.** `deployContract` in the 5.0.0 project with the real
`indexerPublicDataProvider` (Preview; Preprod through Blockfrost with the project id from the
environment, never printed) and proof, wallet, midnight and private-state providers that throw on
any use, so nothing was proved, signed or sent:

| Build, network | Result |
|---|---|
| 0.36.0 (`CompiledContract.make` … `withCompiledFileAssets`), Preview | passed every era check; stopped at the stub `walletProvider.getCoinPublicKey` |
| 0.36.0, Preprod | `EraMismatchError`, reason `ledger9-artifact-on-ledger8-network` |
| 0.31.1 (`new Contract({})`, runtime 0.16.0 in its own `node_modules`), Preview, default provider | `ZkArtifactIntegrityError: no ZK artifact manifest (compiler/contract-manifest.json) was found; integrity verification is required. …` |
| the same, provider `{ verify: 'require-if-present' }`, Preview | logged `no ZK artifact manifest … skipping ZK artifact integrity verification`, then `EraMismatchError`, reason `ledger8-deploy-on-ledger9-network` |
| the same, Preprod | passed the era check; stopped with `ProviderEraUnsupportedError` because the stub proof provider declares no era |
| 0.35.0 (runtime 0.20.0 in its own `node_modules`), Preview, with or without the option | `EraMismatchError`, reason `unknown-artifact-runtime-version`, "The artifacts declare compact-runtime 0.20.0." |
| 0.35.0 loading the project's runtime 0.21.0 | `CompactError: Version mismatch: compiled code expects 0.20.0, runtime is 0.21.0` on import |

**After the code review** (same day): the compiled-contract fix text now separates a patch
difference on the same ledger (a fake `checkRuntimeVersion('0.21.1')` on Mainnet: "Same ledger,
different release"); midnight-js 5's ledger 8 copy is found by resolving `compact-runtime-ledger8`
from each protocol copy, not by folder name (a pnpm install of the 5.0.0 project gave `WARN an
unused copy is another version` before, `OK` after, exit 0); and a ledger 8 build on a ledger 9
network is `WARN` rather than `MISMATCH`, with the on-chain runtime compared against midnight-js 5's
ledger 8 copy. The 0.31.1 contract with its own runtime 0.16.0 (the pre-fork call setup) exits 0;
the same build loading the project's 0.21.0 still exits 2 (`Runtime the contract loads`). Every
earlier case gives the same exit code.

Not reproduced: `ledger8-maintenance-on-ledger9-network`, and a call to a ledger 8 contract
deployed before the fork (needs one on Mainnet, or a network that forks).

**After Norman's review on #288** (2026-11-07):

- `--network mainnet --proof-server` with a stand-in answering `/version` as `8.1.3`, on the
  0.36.0 build: `Proof server … MISMATCH can't read the ZKIR v3 circuits`, exit 2 (his run against a
  real 8.1.3 got `Unsupported ZKIR version` on `/k`). With `9.0.0`: `OK`. The 0.31.1 build on Preprod
  with `8.1.3`: `OK`.
- The midnight-js 5.0.0 project with the 0.31.1 contract on its own 0.16.0, `--network preprod`:
  `Compact runtime … WARN 0.21.0 is midnight-js 5's own, for ledger 9 contracts`, midnight-js and
  compact-js `DIFFERS`, exit 0 (before: `MISMATCH`, exit 2).
- `deployContract` with the 0.31.1 build wrapped in `CompiledContract.make` (provider with
  `require-if-present`), Preview: `EraMismatchError`, reason `ledger8-artifacts-in-ledger9-container`,
  "… pass the contract instance the ledger 8 toolchain generated instead of a CompiledContract
  container. The artifacts declare compact-runtime 0.16.0."
- Preprod through Blockfrost: `system_version` `2.1.101-913ec011`, `midnight_ledgerVersion` `8.1.3`,
  `specVersion` 1000300.
- Every earlier case gives the same exit code, including the pnpm install.

## Second npm scope and `ir-source[v3]` (2026-11-25)

- **midnight-js under `@midnightntwrk/`.** midnight-js 5.0.1 and later are also published as
  `@midnightntwrk/midnight-js-*`. Before this change the script looked only under
  `@midnight-ntwrk/`, so a project on the new scope showed Midnight.js as `not installed` and
  midnight-js's own `compact-runtime-ledger8` copy as an unused copy to remove. Tested on a
  scratch install of `@midnightntwrk/midnight-js-protocol` and `-contracts` 5.0.1 with
  `@midnight-ntwrk/compact-runtime` 0.21.0 and a compiled directory inside the project: the old
  script exits 0 but shows Midnight.js as `not installed` and the 0.16.0 copy as a `WARN`; the
  new one reports Midnight.js 5.0.1 OK and the 0.16.0 copy as midnight-js 5's. Not tested: the
  pre-fork layout on the new scope, where the review expected the old script to report a
  `MISMATCH`.
- **`ir-source[v3]` on a ledger 9 network.** The ZKIR row counted any `ir-source[v3` header as
  v3, so a 0.31.1 build made with `--feature-zkir-v3` (`ir-source[v3]`, which proof server 9
  rejects with `Unsupported ZKIR tag`, per the proof server runbook) passed as OK. It is now a
  `MISMATCH` with a fix to recompile. Same scratch project: `[v3-generic]` exits 0, `[v3]`
  exits 2.

## Compiler 0.37.0 ahead of midnight-js (2026-12-02)

Compact toolchain 0.37.0 was released on 2026-12-01 and is what a bare `compact update` installs. Its output
calls `checkRuntimeVersion('0.22.0')`. midnight-examples' token-transfers (main at `8603247`, midnight-js
5.0.1, `@midnight-ntwrk/compact-runtime` 0.21.0), with its pragma changed to `>= 0.28`, compiled with
`+0.37.0 --skip-zk` and failed on import: `CompactError: Version mismatch: compiled code expects 0.22.0,
runtime is 0.21.0`. The `+0.36.1` build imported. With the example's own `pragma language_version 0.28;`,
0.37.0 refuses to compile (`language version 0.29.0 mismatch`). `check-versions.mjs --network preprod` on the
0.37.0 build: `Compiled contract wants runtime 0.22.0 … MISMATCH built by an unsupported compiler`, and the
fix to rebuild with `+0.36.1`.

midnight-js 5.0.1 (`@midnight-ntwrk`) and 5.0.3 (`@midnightntwrk`) both pin compact-js 3.0.2 and runtime
0.21.0. compact-js 6.0.0 (`@midnightntwrk/compact-js`, 2026-12-02) moves ledger 9 to runtime 0.22, and
midnightntwrk/midnight-js#1784 (merged 2026-12-02) moves midnight-js main to it, so the era row now reads the
5.0.1 package instead of `era.ts` on main. Filed as servicedesk#357.

servicedesk#357 was closed on 2026-12-02 as a version mismatch, not a bug, with the docs to follow once a
compatible midnight-js is published, so the runbook no longer has a row on it: the support matrix rows
(compiler 0.36.1, runtime 0.21.0) change when that happens. On 2026-12-03 `@midnightntwrk/midnight-js-protocol`
6.0.0 was on npm, pinning `@midnight-ntwrk/compact-runtime` 0.22.0 and `@midnightntwrk/compact-js` 6.1.0,
while `midnight-js`, `midnight-js-contracts` and `testkit-js` were still 5.0.3 and the matrix still listed 5.0.1.

## Matrix moves to compiler 0.37.0 and midnight-js 6 (2026-12-05)

midnight-docs@34c8bc4a6e (2026-12-05 00:14 UTC) moved every network to Compact toolchain 0.37.0,
`@midnight-ntwrk/compact-runtime` 0.22.0, and Midnight.js and testkit-js 6.0.0 under `@midnightntwrk`,
with `@midnightntwrk/compact-js` 6.1.0 and `@midnightntwrk/platform-js` 4.0.0. From then the script exited 1
on every network ("can't place runtime 0.22.0 on a ledger era"), so Diagnose 1 gave no answer. The daily
fact check flagged the matrix rows (servicedesk#363), not the script.

What changed in the script:

- `RUNTIME_ERA` has 0.22 (ledger 9).
- What the installed midnight-js accepts comes from the `compact-runtime` and `compact-runtime-ledger8`
  versions its `midnight-js-protocol` declares, not from a table: 5.0.1 declares 0.21.0 and the alias, 6.0.0
  declares 0.22.0 and the alias, 4.1.1 declares 0.16.0. The latest 5.0.4 prereleases (from 2026-12-02) already declare 0.22.0, so a
  table keyed on the major would be wrong for them. A new row, "midnight-js places the build", is a
  `MISMATCH` when the build's runtime minor is in neither. This is nel349's first point on servicedesk#358: a
  project with midnight-js 6 and runtime 0.21.0 forced through `overrides` printed "no mismatch found" for a
  0.36.1 build that midnight-js refuses. It is now caught whatever the matrix says.
- The previous ledger 9 set (every installed midnight-js declares the same ledger 9 runtime, not the
  matrix's) is `WARN`, not `MISMATCH`, wherever its parts agree: the Compact runtime, Midnight.js and
  compiled-contract rows. A consistent midnight-js 5.0.1, runtime 0.21.0 and 0.36.1 project runs on ledger 9;
  calling it a mismatch would push a deployed project to recompile, which can change its verifier keys
  (midnight-js v6.0.0 breaking changes, item 1). The fix line says to move all three together. If the set
  is newer than a lagging matrix, it says so, and says to keep the set and check again when the matrix moves.
- A wrong runtime copy that midnight-js itself loads, while its protocol declares another version, is
  reported as forced by an override or lockfile pin, since pinning the runtime again won't help.
- Compact JS, Platform JS, testkit-js and DApp Connector API are read from both scopes, and the mixed
  midnight-js check covers `@midnightntwrk/midnight-js-*` too.

Reproduced on scratch npm projects, each with a 0.36.1 build and a 0.37.0 build (the counter, `--skip-zk`
off) inside the project. The import column is `import()` of `contract/index.js`; the era column is the
installed midnight-js-contracts' `RUNTIME_VERSION_TO_ERA` for the build's `runtime-version`. Script exit
codes are against the live matrix.

| Project | 0.36.1 build | 0.37.0 build |
|---|---|---|
| midnight-js 5.0.1, runtime 0.21.0 | import ok, v9; exit 0 (`WARN` previous set) | `Version mismatch: compiled code expects 0.22.0, runtime is 0.21.0`, no era; exit 2 |
| midnight-js 5.0.1, runtime 0.22.0 at the root | `Version mismatch: … expects 0.21.0, runtime is 0.22.0`; exit 2 | import ok, no era; exit 2 |
| midnight-js 6.0.0, runtime 0.22.0 | `Version mismatch: … expects 0.21.0, runtime is 0.22.0`, no era; exit 2 | import ok, v9; exit 0 |
| midnight-js 6.0.0, runtime 0.21.0 by `overrides` | import ok, no era; exit 2 (the old script: 0) | `Version mismatch: … expects 0.22.0, runtime is 0.21.0`; exit 2 |

Against the previous matrix (midnight-docs@89550e27bf, 0.36.1 and 5.0.1), the old and new scripts agree on
six of the eight; the new one exits 2 for the override case (the bug above) and 0 for midnight-js 6 with the
0.37.0 build, which works, labelled "a newer ledger 9 set than the matrix".

Also checked: the pre-fork layout on midnight-js 6 (an npm workspace whose contract package depends on
runtime 0.16.0 and `@midnight-ntwrk/onchain-runtime-v3` 3.1.2, with a 0.31.1 build) gives `WARN` "ledger 8
build: calls to pre-fork contracts only", shares the on-chain runtime, and exits 0. Proof server 9.0.2 answers
`POST /k` with 6 for both the 0.36.1 and 0.37.0 `.bzkir`. compactc 0.37.0 with `--feature-zkir-v3` prints only
the usage line, as 0.36 does. The `ContractTypeError` row ("Deployed verifier key differs from the local one")
is from the midnight-js 6.0.0 dist and its migration guide, step 4; it was not reproduced, since it needs a
contract deployed from a 0.36.1 build whose keys 0.37.0 changes.

Not tested: midnight-js 6 against a live network, and pnpm or Yarn layouts of midnight-js 6.

