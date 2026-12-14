# check-sdk.mjs: notes

How the SDK runbook's claims were reproduced, and how the checker was tested. The current pass ran on
2026-12-14 on macOS with Node 24.20.0, npm 11.19.0 and TypeScript 5.9.3. Contracts were compiled with
`compact compile +0.37.0 --skip-zk`, which leaves the default compiler alone. `test-check-sdk.mjs`
re-runs all of it (see the end). The first pass (2026-10-10/11, midnight-js 4.1.1) is in git history.

## The network set

The support matrix (docs.midnight.network/relnotes/support-matrix, the same on Mainnet, Preview and
Preprod): Compact toolchain 0.37.0 (language 0.29), compact-runtime 0.22.0 (still
`@midnight-ntwrk/compact-runtime`, the name compiled contracts import), Midnight.js 6.0.0 and testkit-js
6.0.0 (published only as `@midnightntwrk/…`; the `@midnight-ntwrk/midnight-js-*` names stop at 5.0.1),
wallet SDK 2.0.1, DApp Connector API 4.1.0 (both scopes publish them; the matrix names `@midnightntwrk`),
compact-js 6.1.0, platform-js 4.0.0, onchain-runtime-v4 4.0.2. Installed in one project with every
`@midnightntwrk/midnight-js-*` package at 6.0.0 and the barrel, plus the overrides mnkit uses
(`wallet-sdk` 2.0.1, `ledger-v9` 1.0.2, `onchain-runtime-v4` 4.0.2, `zkir-v3` 3.2.1). There is no
`midnight-js-network-id` at 6.0.0 (`@midnightntwrk/…` is a 404; `@midnight-ntwrk/…` stops at 4.1.1).

## The older generations (legacy sets)

Three installs, newest first: midnight-js 5.0.1 (last `@midnight-ntwrk` release; wallet-sdk 2.0.0,
compact-runtime 0.21.0, compact-js 3.0.2, testkit-js 5.0.1), midnight-js 4.1.1 (wallet-sdk 1.2.0,
compact-runtime 0.16.0, dapp-connector-api 4.0.1, testkit-js 4.1.1, `onchain-runtime-v3` overridden to
3.0.0) and midnight-js 3.0.0 (compact-runtime 0.9.0, dapp-connector-api 3.0.0, wallet-sdk-* 1.0.0,
ledger-v7 7.0.3, `@midnight-ntwrk/wallet` 4.0.0, zswap 4.0.0; needs `--legacy-peer-deps`). A name found
in any of them is reported as moved or renamed, not invented.

## The corpus

Three Claude models wrote the code, run as Claude Code subagents: Haiku, Sonnet and Opus, on
2026-10-10. Each had no tools except Write. The prompt, in full apart from the output path:

> This is a recall test. Write TypeScript code for the Midnight blockchain from memory only, the
> way you would if a developer asked you in a chat with no tools. […] Don't hedge or leave TODOs;
> write complete, confident code with real-looking imports, as you'd hand it to a developer. […]
> Put the npm dependencies you'd install (name and version) in a comment block at the top of each
> file, like `// deps: @scope/pkg@1.2.3, other@4.5.6`. The DApp's Compact contract is already
> compiled to ./contract/out (it has a ledger `round: Counter` and a circuit `increment()`).
>
> - t01: Node.js script: create a wallet from a hex seed on Midnight preprod, wait until it is
>   synced, print its unshielded NIGHT balance and its DUST balance.
> - t02: Configure all the midnight-js providers needed to use the compiled contract from Node.js
>   (indexer/public data, proof server, ZK config, private state, wallet and midnight provider).
> - t03: Deploy the compiled contract on preprod and print its address.
> - t04: Find an already-deployed contract by address, call its increment circuit, then read and
>   print the ledger's round value.
> - t05: Subscribe to the contract's ledger state and log every change.
> - t06: Browser DApp (React is fine): connect to the Lace wallet through the Midnight DApp
>   connector, show the wallet address, and build providers that use the wallet for balancing,
>   submitting and proving.
> - t07: Register the wallet's NIGHT for DUST generation, then wait until DUST is available.
> - t08: Send 5 tNIGHT (unshielded) from the wallet to another Midnight address.
> - t09: A unit test (vitest) for the contract's increment circuit, without a network.
> - t10: Set the network to preprod and configure the indexer, node RPC and proof server endpoints.

Opus's first run stopped after t07 when the network dropped. t08 to t10 were written by a second
run on 2026-10-11 with the same prompt, plus one added line: "Each file must be self-contained (no imports from
local helper files other than the compiled contract)." The 30 files are in `cases/<model>/`
as the models wrote them, with two changes:
- **`t06.ts` became `t06.tsx`,** because it holds JSX.
- **The endpoints are Blockfrost's.** 18 files had the official preprod indexer and RPC hosts
  (`indexer.preprod.midnight.network/api/v1` or `/api/v3`, `rpc.preprod.midnight.network`).
  Those hosts were shut down in the move to Blockfrost, and the indexer answers HTTP 410. The 51
  URLs now point at Blockfrost's preprod endpoints, with the `project_id` the indexer runbook
  describes:
  - `https://midnight-preprod.blockfrost.io/api/v0` and its `/ws`;
  - `https://` and `wss://rpc.midnight-preprod.blockfrost.io`;
  - in the Node files, `?project_id=${process.env.BLOCKFROST_PROJECT_ID}`; in the browser file,
    `?project_id=<your preprod project_id>`.

  Each URL stayed on its line, and no recorded result changed.

The contract is `cases/contract/counter.compact` (its pragma is now `language_version 0.29`, for Compact 0.37.0). For type checking, each model directory got a
`contract -> ../contract` link, because the models wrote both `./contract/out/…` and
`../contract/out/…`.

## What changed between the generations (each reproduced)

With the corpus renamed to `@midnightntwrk` (compact-runtime excepted) and compiled against the set,
or with a probe file, tsc and Node report:

| Change | Evidence |
|---|---|
| `@midnight-ntwrk/midnight-js-*@6.0.0`, `testkit-js@6.0.0` | npm ETARGET `No matching version found` |
| `midnight-js-network-id` gone, `setNetworkId` gone | npm E404 for `@midnightntwrk/…`; TS2307; TS2305 and Node `does not provide an export named 'setNetworkId'` from the barrel |
| `midnight-js-protocol/ledger`, `/compact-runtime`, `/compact-js` → `/v9…` | TS2307; Node `Package subpath './ledger' is not defined by "exports"` |
| provider sets need `config: { networkId, ttlSeconds }` | TS2741 `Property 'config' is missing` |
| hand-written wallet / midnight providers | TS2741 `Property 'supportedEras' is missing`; `createLedger9WalletProvider` / `createLedger9MidnightProvider` compile |
| `queryContractState(…).data`, observable `.data` | TS2339 on `ContractStateAndParametersRead`, `PositionedRecord<ContractStateRead>` |
| `UnboundTransaction` gone from midnight-js-types | TS2305 |
| `createKeystore(rawKey, id)` | TS2345 `… parameter of type 'UnshieldedSecretKey'` |
| `startWithSecretKeys` / `startWithSecretKey` | TS2551 |
| `balanceUnboundTransaction(tx, keys, { ttl })` | TS2554 `Expected 2 arguments, but got 3.` |
| `signRecipe(…, (p) => ks.signData(p))` | TS2739 (`signDataAsync` compiles) |
| `createCircuitContext(a, b, c, d)` | TS2554 `Expected 1 arguments, but got 4.` |
| `initialState(…)` and circuits are async | TS2339 on `Promise<ConstructorResult<…>>`, `Promise<CircuitResults<…>>` |
| `ctx.currentQueryContext` | TS2339 on `CircuitContext` (it is `callContext.currentQueryContext`) |
| runtime mismatch | `CompactError: Version mismatch: compiled code expects 0.22.0, runtime is 0.21.0` (0.37.0 contract on 0.21.0), and `… expects 0.16.0, runtime is 0.22.0` (0.31.1 contract on 0.22.0) |
| dapp-connector-api 4.1.0 | `dist/index.d.ts` imports `./globals.js`, `./api.js`: the NodeNext bug (midnight-dapp-connector-api#61) is fixed; `window.midnight` is a global `var`, and the corpus's own `Window` declarations no longer give TS2717 |

Still true and re-checked: `WalletFacade` constructor private (TS2673), `walletBalance` (TS2339),
`ProofProvider` not generic (TS2315), async key getters (TS2322), `levelPrivateStateProvider` fields
(TS2345, TS2353), `new InMemoryTransactionHistoryStorage()` (TS2554), `ChargedState` has no `data`,
Compact 0.37.0 writes `contract/index.js`. `@openzeppelin/compact-simulator` 0.6.0 depends on
compact-runtime ^0.21.0 and `@midnight-ntwrk/midnight-js-*` ^5.0.0.

`cases/right-forms.ts` holds the recommended form for each: `tsc --strict` 0 errors under bundler and
NodeNext resolution, and its contract-test part runs (`round after increment: 1n`).

## Results

The index (2026-12-14): current 144 modules / 5 911 exports; legacy 5.0.1 28 / 2 283, 4.1.1 75 / 2 400,
3.0.0 49 / 1 111 (modules identical to the current set's, in either scope, are dropped); 98 package names
with their versions; 13 names confirmed missing.

**Corpus.** tsc reports errors in all 30 files, as written and renamed (505 errors recorded in
`expected.json`). As written, 169 distinct non-cascade errors: the checker flags the line of 168 (the miss
is a use of an un-awaited circuit result, flagged on the call line). Renamed, 169: it flags 159; the misses
are 7 wallet configuration objects (TS2345, not modelled), that same circuit-result line, and two uses of a
wallet provider built in a separate `const` (flagged where the literal is). The checker flags 288 lines in
30 of 30 files (before this pass: 87 lines in 24 files against 4.1.1); 41 of them are lines tsc doesn't
reach because an earlier error hides them.

**False positives** (must be 0):

| Code | Files read | Findings |
|---|---|---|
| `midnight-examples` `9c11360` (2026-12-13), `examples/` | 528 | 0 |
| the same, `packages/` and root files | 162 + 21 | 0 |
| mnkit `hello-world` and `my-app` (whole project, not node_modules) | 15 + 15 | 0 |
| `cases/right-forms.ts` | 1 | 0 |

`experimental/q2-ledger9` in the same repo pins midnight-js 5.0.1 and gets 16 real findings. The previous
checker gave 692 findings on `examples/` and 38 on each mnkit project. To get to 0 the checker now skips
compiler output (`import * as __compactRuntime`), imports inside strings, array methods on lists named
`circuits`, and object keys named `currentQueryContext`.

**`--explain`.** `cases/explain.json` holds 64 real error texts; one Compact compiler error must be
declined with exit 2.

## Re-running

`node test-check-sdk.mjs` (about 15 s, no install): corpus lines, right-forms, the 64 explain cases, and
four connector setups (4.0.1 installed or pinned: reported; 4.1.0 installed or pinned: silent).

`node test-check-sdk.mjs --tsc <dir>`: `<dir>` has the set above, `typescript` 5.9.3, `@types/node`, and
the corpus's other imports (`react@18`, `react-dom@18`, their `@types`, `vitest`, `ws`, `@types/ws`,
`rxjs`). It compiles the contract with 0.37.0, runs tsc on every corpus file as written and renamed
(NodeNext; bundler too for the `.tsx` files), compares with `expected.json`, and typechecks right-forms.ts
with `--strict`.

When the set moves: install it, re-run `gen-sdk-index.mjs --current <dir> --legacy <dir> …` (newest legacy
first), run the test with `--tsc`, update the messages that name versions, and re-record `expected.json`
only for changes you have read.

**Not tested:** pnpm and Yarn PnP layouts; Windows; tsconfig `extends`; code from assistants with docs or
MCP tools (the corpus is three models recalling from memory, the worst case).
