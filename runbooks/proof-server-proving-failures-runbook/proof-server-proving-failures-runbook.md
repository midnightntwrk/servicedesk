---
title: "Proof server and proving failures"
when_to_use: "A deploy or contract call fails while it's being proved: the error names the proof server (connection refused, a 400, 404, 429 or 500 from it, a timeout) or only says `Wallet.Proving: Failed to prove transaction`, or the proof-server container exits, never listens, or is killed."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-10-10"
last_reviewed: "2026-12-02"
error_strings:
  - "Failed Proof Server response"
  - "Proof Server request failed"
  - "proveTx rejected the transaction"
  - "Wallet.Proving: Failed to prove transaction"
  - "Failed to connect to Proof Server"
  - "the Proof Server did not answer within"
  - "Failed to prove: Job Queue full"
  - "Failed to prove: internal error"
  - "connect ECONNREFUSED"
  - "couldn't find built-in key"
  - "Unsupported ZKIR version"
  - "Unsupported ZKIR tag"
  - "Giving up."
  - "bash: --: invalid option"
  - "bash: -c: option requires an argument"
  - "Invalid protocol scheme"
  - "UND_ERR_INVALID_ARG: invalid content-length header"
review_when:
  - "The matrix moves off proof server 9.0.2: re-check the image's entrypoint and cache path (Root cause 2 and 3, Remediation 1) against the new tag, and run the checker against it."
  - "midnight-js or the wallet SDK changes how its proof client retries, times out or reports a refusal: re-check the Symptom table and Remediation 5."
  - "A new ZKIR version ships: re-check Root cause 4 and the checker's test proof."
---

# Runbook: Proof server and proving failures

A deploy or a contract call fails before it reaches the network, while it's being proved. Most cases come down to how the proof server was started: it's still downloading keys, it exited, it keeps its keys where a new container can't find them, or it's published on a port it doesn't listen on. The rest are a wrong URL, a rejected request, a full queue, a timeout or memory. Match the error, confirm it with one read-only script, and start the proof server so it stays up and logs why it rejects things.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**, **inferred** or **not tested** has none, so trust it less.

## Symptom

Two clients talk to the proof server and report the same failure differently. midnight-js proves the contract's circuits; the wallet SDK proves the fee (the DUST spend) and any shielded coins it balances. **Measured** unless marked: on proof server 9.0.2 and 9.0.0 with midnight-js 5.0.x and wallet SDK 2.0.x, and on 8.x for the rows that say so.

| If you see | Go to |
|---|---|
| `ProviderFailedError: proveTx rejected the transaction`, with `connect ECONNREFUSED …` or `read ECONNRESET` three causes down | Diagnose 1, 2, then Remediation 1 |
| The same, with `getaddrinfo ENOTFOUND …` or `wrong version number` | Remediation 3 |
| The same, with `TimeoutError` (after 300 s) | Remediation 5 |
| `ProofServerError: Failed Proof Server response: url="…", code="404"` | Remediation 3 (the URL has a path) |
| `… code="400"` | Diagnose 2, Remediation 4 |
| `… code="429"` | Remediation 5 |
| `… code="500"` after about 7 s of retries (**measured**) | Diagnose 2: read the server log. A job past its timeout (`failed to complete job`) only comes after 600 s: Remediation 5 |
| `Invalid protocol scheme: 'localhost:'` or `TypeError: Invalid URL`, before any request | Remediation 3 |
| `ENOENT: no such file or directory, open '<dir>/keys/<circuit>.verifier'` | Remediation 4 (the zk-config directory) |
| `(FiberFailure) Wallet.Proving: Failed to prove transaction`, with the reason only in the cause chain | Diagnose 1 |
| Its innermost cause is `Failed to connect to Proof Server` | Diagnose 2, then Remediation 1 or 6 |
| Its innermost cause is `Failed to prove: Job Queue full` (only after the wallet's 5 minutes of retries) or `the Proof Server did not answer within 10 minutes` | Remediation 5 |
| Its innermost cause is `Failed to prove: internal error` | Diagnose 2: read the server log |
| The wallet's cause is `Transport error` with `UND_ERR_INVALID_ARG: invalid content-length header`, and no `/prove` reaches the server's log | Remediation 7 |
| The container exits with code 1 after `Failed to fetch data from https://srs.midnight.network/… Giving up.` | Remediation 2 |
| The container runs, but its log ends in `Fetching '…' - … bytes downloaded` and never says `listening on` | Remediation 2 |
| Every new container downloads its keys again | Remediation 1 (the volume path) |
| The container exits with code 2 at once, `bash: --: invalid option` or, after `-v`, `bash: -c: option requires an argument` (8.x and 9.0.0 only) | Remediation 1 |
| The container exits with code 137 and `docker inspect` shows `"OOMKilled": true` | Remediation 6 |

`console.error(err)` prints the wallet's cause chain; `err.message` doesn't. In a midnight-js error, read the `cause` chain the same way.

### Not this runbook

- **A `1010` rejection after the proof succeeded.** Proving worked; the node refused the transaction. See the [node rejection runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).
- **A hang where no `/prove` ever reaches the server's log** ([servicedesk#107](https://github.com/midnightntwrk/servicedesk/issues/107), [#167](https://github.com/midnightntwrk/servicedesk/issues/167)). The problem is upstream of proving: the wallet, the indexer or the app.
- **A contract that won't compile, or whose key generation crashes.** See the [Compact compile errors](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md) and [zkir key generation](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-zkir-keygen-failures-runbook/compact-zkir-keygen-failures-runbook.md) runbooks.
- **`EraMismatchError` or `Version mismatch`.** The stack isn't one set. See the [toolchain runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md).

## Root cause

midnight-js sends `/check` and `/prove` for each circuit, uploading its keys and ZKIR every time; the wallet sends `/prove` for the DUST spend with the server's built-in key. They are configured separately and can point at different servers.

1. **Nothing listens at the URL.** The container isn't running, or publishes another port or none. A mapped port whose server isn't listening yet gets `read ECONNRESET` on Docker Desktop (**measured**; Linux **not tested**).
2. **Keys are downloaded before the server listens.** About 33 MB (**measured**) from `srs.midnight.network`, three attempts per file, then exit code 1. 9.0.2 keeps them in `$MIDNIGHT_PP` (`/var/cache/midnight/zk-params`); 8.x and 9.0.0 in `/.cache/midnight` (**measured**). A volume on the wrong path keeps nothing, so every new container downloads again.
3. **Flags after the image name.** 8.x and 9.0.0 run `bash -c` with one string, so trailing flags are lost or fail with `bash: --: invalid option`. 9.0.2 passes them to the server (**measured**).
4. **The request is rejected (400).** The body says why: a ZKIR midnight-js didn't send because it swallowed a zk-config error ([midnight-js#781](https://github.com/midnightntwrk/midnight-js/issues/781)), a ZKIR version the server can't read, a wallet seed that doesn't own its DUST (**reported**, [midnight-ledger#733](https://github.com/midnightntwrk/midnight-ledger/issues/733)), or a server from another ledger generation.
5. **Capacity and time.** The server queues 10 jobs and refuses more with 429; midnight-js doesn't retry a 429, the wallet does for up to 5 minutes. A job past 600 s comes back as 500 ([midnight-ledger#223](https://github.com/midnightntwrk/midnight-ledger/issues/223)), and midnight-js retries a 500 three times. midnight-js gives up after 300 s, the wallet after 10 minutes without a reply.
6. **Memory.** The server is killed mid-proof (exit 137). Signature-check and `sha512` circuits peaked at 3.3 to 6.2 GB on 9.0.0 (**measured**).
7. **A client transport bug.** `wallet-sdk-prover-client` before 1.2.3 sent a header undici 8.2 rejects, so no request leaves the process (**reported**, [servicedesk#38](https://github.com/midnightntwrk/servicedesk/issues/38)).

**Not causes (measured):** built-in keys with a self-hosted server, CORS, `localhost` or a trailing slash in the URL.

## Before you start

- **You need** Node 20 or later for the checker, and Docker if the proof server runs in it.
- **Safety.** Every Diagnose step only reads. The checker sends one test proof of a fixed public circuit; it starts, stops, signs and submits nothing. Remediation restarts containers and changes their settings; nothing touches a wallet or a chain.

## Diagnose

1. **Which client failed?** `ProofServerError` or `proveTx rejected the transaction` is midnight-js, using the URL given to `httpClientProofProvider`. `Wallet.Proving` is the wallet, using its own `provingServerUrl` (`proofServer` in testkit). Print the whole error with `console.error(err)` or `util.inspect(err, { depth: null })`.

2. **Run the checker against that URL,** on the machine that runs the proof server:

   ```sh
   node runbooks/proof-server-proving-failures-runbook/scripts/check-proof-server.mjs http://127.0.0.1:6300 --network preprod
   ```

   Give `--network` the network the app targets; for a local devnet any value works, since it only picks the matrix version to compare with. The checker is in the [servicedesk repo](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/proof-server-proving-failures-runbook/scripts/check-proof-server.mjs) and needs no install. It reads `/health`, `/version`, `/proof-versions` and `/ready`, compares the version with the support matrix, sends one `/check` and one `/prove` of a known-good Counter circuit, and, if a proof-server container publishes the port, reads its `docker inspect` and `docker logs`. Expect `RESULT: this proof server can prove` and exit 0. Then the server is fine: look at the client's URL, its zk-config files, its timeout, and the wallet's own URL.

   Exit 2 prints `FAIL` rows and a "What to do" list, each line saying what to change: the version, a container that exited, keys still downloading or kept inside the container, a published port the server doesn't listen on, logging that isn't verbose, and `Job Queue full`, `failed to complete job` or `BadInput(…)` in the log. The Symptom table maps each to a Remediation. Exit 1 means it couldn't run: check the URL and that Node is 20 or later, then use step 3.

3. **Without Node,** by hand:
   - `curl -sS http://127.0.0.1:6300/health` and `curl -sS http://127.0.0.1:6300/version`
   - `docker ps -a`, and `docker logs --tail 50 <name>`: look for `listening on`, `Fetching`, `Giving up` and `Error in response`
   - `docker inspect -f '{{.State.OOMKilled}} {{.State.ExitCode}} {{json .Mounts}}' <name>`

## Remediation

1. **Start the proof server so it keeps its keys and logs its errors.** Use the matrix tag, a volume on the image's cache path, and verbose logging:

   ```sh
   docker run -d --name proof-server -p 127.0.0.1:6300:6300 \
     -e MIDNIGHT_PROOF_SERVER_VERBOSE=true \
     -v midnight-zk-params:/var/cache/midnight \
     --restart unless-stopped \
     midnightntwrk/proof-server:9.0.2
   ```

   With Compose:

   ```yaml
   services:
     proof-server:
       image: 'midnightntwrk/proof-server:9.0.2'
       ports: ['127.0.0.1:6300:6300']
       environment:
         MIDNIGHT_PROOF_SERVER_VERBOSE: 'true'
       volumes: ['midnight-zk-params:/var/cache/midnight']
       restart: unless-stopped
   volumes:
     midnight-zk-params:
   ```

   Wait for `listening on: 0.0.0.0:6300` in `docker logs proof-server` before proving. A restart on the same volume listens in about a second with nothing to fetch (**measured**). On 9.0.2 an existing `command: ['midnight-proof-server', '-v']` also works, since the entrypoint runs a command it's given; drop it and use the variable so the file works on every version. On a CI runner where volumes don't persist, cache `/var/cache/midnight` with the runner's cache step, or seed it as in Remediation 2. For another host port, change only the host side (`-p 127.0.0.1:6301:6300`). On 8.x or 9.0.0, mount `/.cache/midnight` instead and pass no command; set options with environment variables.

   *Trade-off:* verbose logging prints every request in hex, private inputs included, and the log grows fast. Keep the log private and turn it off once the problem is found.

2. **Get the keys through a slow or filtered link.** Keep the volume and restart: finished files stay, and each attempt fetches only what's missing. Allow outbound HTTPS to `srs.midnight.network`, or point `MIDNIGHT_PARAM_SOURCE` at a mirror. To seed the volume from a machine that already has the keys:

   ```sh
   docker run --rm -v midnight-zk-params:/dst -v ~/.cache/midnight:/src:ro alpine:3.21 cp -a /src/. /dst/
   ```

   `~/.cache/midnight` holds a `zk-params/` folder, so the volume ends up with the same layout as the image's cache.

   *Trade-off:* a mirror is a host you have to keep in step with releases.

3. **Fix the URL.** Give it a scheme (`http://127.0.0.1:6300`, not `localhost:6300`), use `http://` for a local server, and leave out any path: midnight-js appends `/check` and `/prove`. Set it for both clients. For a remote proof server use `https://`: a proof request carries the circuit's private inputs.

4. **Find out why a request was rejected (400).** Read the body in the error, or the `Error in response: BadInput(…)` line in the verbose log, and match it:
   - **`couldn't find built-in key <circuit>`:** point `NodeZkConfigProvider` at the compiler's output directory, the one with `keys/` and `zkir/`. A browser app's `FetchZkConfigProvider` base URL must serve both folders and return 404, not an HTML page, for a missing file.
   - **`Unsupported ZKIR version`:** run the matrix proof server. **`Unsupported ZKIR tag: 'ir-source[v3]'`:** rebuild the contract with the matrix compiler. See the [toolchain runbook](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md).
   - **`bad input` on `midnight/dust/spend` from the wallet:** check that the wallet's seed owns the DUST it spends.
   - **`expected header tag …` or `Unknown discriminant`:** run the matrix proof server.

5. **Make room for the load.**
   - **For 429,** send fewer proofs at once, or raise `MIDNIGHT_PROOF_SERVER_JOB_CAPACITY` and `MIDNIGHT_PROOF_SERVER_NUM_WORKERS`.
   - **For 500 with `failed to complete job`,** raise `MIDNIGHT_PROOF_SERVER_JOB_TIMEOUT` or give the server more CPU.
   - **For `TimeoutError`,** raise midnight-js's timeout: `httpClientProofProvider({ url, zkConfigProvider, timeout: 900_000 })`, or per call with `proveTxConfig.timeout`. Past 600 s, raise the server's `MIDNIGHT_PROOF_SERVER_JOB_TIMEOUT` as well, or the server answers 500 first.

   *Trade-off:* each extra worker proves in parallel and needs its own memory (Remediation 6).

6. **Give proving enough memory.** Raise Docker's memory limit (Docker Desktop: Settings → Resources) and raise the container's own `--memory` limit if it has one. Keep heavy circuits, such as signature checks, on a server with several GB.

7. **Fix the wallet's transport.** Install the matrix wallet SDK, and check with `npm ls @midnight-ntwrk/wallet-sdk-prover-client` that no copy older than 1.2.3 is left.

## Confirm fixed

- The checker prints `RESULT: this proof server can prove` and exits 0 against the URL each client uses.
- `docker logs` shows `listening on`, and a restart of the container lists no `Fetching` lines.
- The original deploy or call gets past proving: the next error, if any, is from the node or the indexer, not from either proof client.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- The checker's test proof passes, both clients point at that URL, and the app still gets a 400 whose reason isn't in Remediation 4.
- The matrix proof server rejects a circuit built with the matrix compiler.
- A container on 9.0.2 drops flags, or keeps its keys outside `$MIDNIGHT_PP`.
- A source in Key identifiers disagrees with its row and no step covers that.

Include the checker's full output, the client and its version (`npm ls @midnight-ntwrk/midnight-js-http-client-proof-provider @midnight-ntwrk/wallet-sdk`), the whole error with its causes, and only these lines of the log: `docker logs <name> 2>&1 | grep -E 'listening on|Fetching|Giving up|Error in response'`. Never paste a verbose log as is: it prints each request in hex, and a request carries the circuit's private inputs. Never paste a seed or a wallet's keys.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| Every network's proof server | `github:midnightntwrk/midnight-docs/docs/relnotes/support-matrix.json` | `"tag": "proof-server-9.0.2", "containerTag": "9.0.2"` |
| The image passes flags to the server, and keeps its keys in `$MIDNIGHT_PP` | `github:midnightntwrk/midnight-ledger/flake.nix` | `proof-server-entrypoint` `set -- midnight-proof-server` `MIDNIGHT_PP=/var/cache/midnight/zk-params` |
| The server's settings and their defaults: port, verbose logging, queue, workers, job timeout | `github:midnightntwrk/midnight-ledger/proof-server/src/main.rs` | `default_value_t = 6300` `env = "MIDNIGHT_PROOF_SERVER_VERBOSE"` `default_value_t = 10, env = "MIDNIGHT_PROOF_SERVER_JOB_CAPACITY"` `default_value_t = 2, env = "MIDNIGHT_PROOF_SERVER_NUM_WORKERS"` `default_value_t = 600.0` `env = "MIDNIGHT_PROOF_SERVER_JOB_TIMEOUT"` |
| Where keys download from, how to change it, and three attempts per file | `github:midnightntwrk/midnight-ledger/base-crypto/src/data_provider.rs` | `MIDNIGHT_PARAM_SOURCE` `https://srs.midnight.network/` `const RETRIES: usize = 3;` `Giving up.` |
| The server's refusals | `github:midnightntwrk/midnight-ledger/proof-server/src/worker_pool.rs` | `Job Queue full` `failed to complete job` |
| midnight-js's timeout, retries and error texts | `npm:@midnight-ntwrk/midnight-js-http-client-proof-provider@5.0.1/dist/index.js` | `const DEFAULT_TIMEOUT = 300000;` `retries: 3,` `retryOn: [500, 503]` `Failed Proof Server response` `Proof Server request failed` |
| The wallet's retries, request cap and timeout | `npm:@midnight-ntwrk/wallet-sdk-prover-client@2.0.1/dist/effect/HttpProverClient.js` | `const mayPass = (status) => status === 429 \|\| (status >= 502 && status <= 504);` `const DEFAULT_MAX_CONCURRENT_REQUESTS = 10;` `const REQUEST_TIMEOUT_MINUTES = 10;` `Schedule.upTo(Duration.minutes(5))` `Failed to connect to Proof Server` |
| midnight-js still swallows some zk-config errors | `issue:midnightntwrk/midnight-js#781` | `open` |
| Job timeouts still come back as a plain 500 | `issue:midnightntwrk/midnight-ledger#223` | `open` |

## Reference material

- **Script:** [scripts/check-proof-server.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/proof-server-proving-failures-runbook/scripts/check-proof-server.mjs) reads a proof server's status and its container, and sends one test proof. Measurements and the reproductions behind them are in [scripts/check-proof-server.NOTES.md](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/proof-server-proving-failures-runbook/scripts/check-proof-server.NOTES.md).
- **Worked cases:** [servicedesk#38](https://github.com/midnightntwrk/servicedesk/issues/38) (content-length), [#40](https://github.com/midnightntwrk/servicedesk/issues/40) (hosted URLs that no longer resolve), [#81](https://github.com/midnightntwrk/servicedesk/issues/81) (`/check` 400, which a missing ZKIR reproduces), [#203](https://github.com/midnightntwrk/servicedesk/issues/203) (prover key sizes and memory).
- **Upstream:** [servicedesk#242](https://github.com/midnightntwrk/servicedesk/issues/242) (the image dropped flags before 9.0.2, and gives up after three failed downloads), [servicedesk#243](https://github.com/midnightntwrk/servicedesk/issues/243) (midnight-js drops the server's response body), [midnight-ledger#625](https://github.com/midnightntwrk/midnight-ledger/issues/625) (circuit-level 400s).
- **Docs:** [support matrix](https://docs.midnight.network/relnotes/support-matrix), [local proving](https://docs.midnight.network/guides/local-proving).
