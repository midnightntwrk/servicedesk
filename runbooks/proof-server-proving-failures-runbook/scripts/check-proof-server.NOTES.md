# check-proof-server.mjs: notes

How the proof-server runbook's claims were reproduced, and how the checker was tested. Everything
ran on 2026-10-10 on macOS (x86_64, 8 CPUs, 16 GB) with Docker Desktop 28.0.4 (8 GB VM) and
Node 24.20.0, over a slow link (12 to 87 KB/s measured). That made the download failures easy to
reproduce.

## Setup

- **Local network:** `midnight-local-dev` at `902561d` (`standalone.yml`), with the node image
  changed to `midnightntwrk/midnight-node:1.0.400` (indexer-standalone 4.3.3, `CFG_PRESET=dev`).
  Its proof server was started with a single-string command, verbose logging and a key-cache bind
  mount.
- **Proof servers:** `midnightntwrk/proof-server` 8.1.3
  (`sha256:63e775263596a5681f599fe608a2496d9ec1f97c3854e67ed7768c1807742510`, amd64), 8.1.0 and
  8.0.3, plus one container per case with the setting under test.
- **Client:** midnight-js 4.1.1 (`midnight-js-contracts`, `http-client-proof-provider`,
  `node-zk-config-provider`, `indexer-public-data-provider`), `testkit-js` 4.1.1 for the wallet
  (`MidnightWalletProvider` on the dev genesis seed), wallet SDK 1.2.0
  (`wallet-sdk-prover-client` 1.2.3), `compact-runtime` 0.16.0.
- **Contracts,** compiled with `compact compile +0.31.1` (keys included):
  - `export ledger round: Counter; export circuit increment(): [] { round.increment(1); }`
  - a one-circuit shielded mint (`mintShieldedToken(…, left<ZswapCoinPublicKey, ContractAddress>(disclose(ownPublicKey())))`)
- **Harness:** a script built the wallet once, deployed the contract, then called `increment` once
  per case. midnight-js got the case's proof-server URL, the wallet got `PS_WALLET`, and every
  error's cause chain was printed.
- **Two helpers:**
  - a logging proxy that saved each request body and recorded its status and time;
  - a fake server that answers GETs like a healthy proof server and every POST with a chosen
    status, or drops the connection.

One harness problem had to be fixed first. A fresh `npm install` of that set put
`onchain-runtime-v3` 3.1.2 at the root (from `compact-runtime`'s `^3.0.0`), while
`midnight-js-protocol` kept its own 3.0.0. Deploy worked, but every `callTx` failed with `Error:
expected instance of StateValue` in `new ChargedState`
(`midnight-js-contracts/src/internal/transaction.ts:165`). It took an npm `overrides` to 3.0.0
plus `npm dedupe` to leave one copy. This is the toolchain runbook's "two copies" case, but it
breaks calls, not deploys: worth adding there.

## Requests per call (logging proxy)

| Call | Client | Request | Body | Time |
|---|---|---|---|---|
| Counter `increment` | midnight-js | `POST /check` | 213 B | 67 ms |
| | midnight-js | `POST /prove` (key material included) | 15 689 B | 0.8 s |
| | wallet | `POST /prove` (`midnight/dust/spend`, no key material) | 1 514 B | 3.7 s |
| Shielded mint | midnight-js | `POST /check` | 895 B | 24–84 ms |
| | midnight-js | `POST /prove` (`midnight/zswap/output`, no key material) | 513 B | 18.9–22.7 s |
| | midnight-js | `POST /prove` (contract circuit, key material included) | 5 210 528 B | 20.3–23.0 s |
| | wallet | `POST /prove` (DUST spend) | 1 546 B | 4.3 s |

The mint's `midnight/zswap/output` proof went out with no key material, because the app's
`NodeZkConfigProvider` has none for built-ins. The proof server answered 200, with the
`midnight/zswap/output` call proved from its own keys. That contradicts
[midnight-expert#209](https://github.com/midnightntwrk/midnight-expert/pull/209)'s "no fallback for
built-in keys" for the HTTP proof server.

## Startup and keys

| Case | Result |
|---|---|
| 8.1.0, no cache, first try | Not listening for 7 min; then `Error: Custom { kind: InvalidData, error: "Failed to fetch data from https://srs.midnight.network/bls_midnight_2p15 after 3 attempts. Giving up." }`, exit 1, 08:34:45 after an 08:27:50 start. The log before it: `error decoding response body. Retrying...` and `error sending request for url (…). Retrying...` / `Giving up.` |
| 8.1.0, no cache, second try (cache bind-mounted) | `listening on` after 6 min 16 s; 18 files (listed in the runbook) |
| `/health` during the download, Docker Desktop port forward | curl `(56) Recv failure: Connection reset by peer`; midnight-js `read ECONNRESET` after 9.2 s |
| Same, a port nothing publishes | curl `(7) Couldn't connect to server`; midnight-js `connect ECONNREFUSED` after 7.2 s |
| Warm cache (bind mount or named volume) | healthy after 3–6 s, 0 downloads; 8.1.3 started from the 8.1.0 cache with 0 downloads |
| Cache with 2 files deleted | downloaded only `k=10` and the DUST verifying key, then listened |
| `MIDNIGHT_PARAM_SOURCE=https://params-mirror.invalid/` | every download went to that host |
| `MIDNIGHT_PROOF_SERVER_NO_FETCH_PARAMS=true`, empty cache | `/health` OK at once; then the first `/prove` of each kind downloaded on demand (`Missing public parameters for k=5…`, `Missing zero-knowledge proving key for Dust spends…`). Counter prove 6.1 s, DUST prove 27.0 s |
| A cold container left running | finished after about 16 minutes; the wallet then proved through it |
| Another cold container, no cache | later gave up and exited 1 (at 10:26:04Z); its last lines were `Fetching zero-knowledge proving key for Zswap inputs - hash mismatch. Giving up.` and the same `Failed to fetch data from …/bls_midnight_2p15 after 3 attempts` error. A truncated download fails verification and counts as a failed attempt |

## Flags and ports

| Command | Result |
|---|---|
| `docker run IMAGE --port 7000` | `bash: --: invalid option`, exit 2 |
| `docker run IMAGE midnight-proof-server -v` (and Compose `['midnight-proof-server', '-v']`) | starts, but no DEBUG lines, so a 400's reason isn't logged |
| `docker run IMAGE 'midnight-proof-server --port 6300 -v'` | DEBUG lines: `Received request: <hex>` and `Error in response: …` |
| `-e MIDNIGHT_PROOF_SERVER_VERBOSE=true` | the same DEBUG lines |
| `-e MIDNIGHT_PROOF_SERVER_PORT=7000`, default command | `listening on: 0.0.0.0:6300` (the image's `--port $PORT` wins) |
| `-e PORT=7000`, default command | `listening on: 0.0.0.0:7000` |
| `-e MIDNIGHT_PROOF_SERVER_PORT=7000` with command `midnight-proof-server -v`, `-p 6312:6300` | `listening on: 0.0.0.0:7000`; `/health` on 6312 → connection reset |

Checked against `flake.nix:236-242` at `proof-server-8.1.3`: entrypoint `bash -c`, command
`midnight-proof-server --port $PORT`, `PORT=6300`. 8.1.3's `--help` lists the same options as
8.1.0.

## Client errors (harness, wallet on a good proof server unless noted)

| Case | Error (end of the message) | Time |
|---|---|---|
| `http://127.0.0.1:6300` | OK | 23–32 s per call |
| `http://localhost:6300`, `http://127.0.0.1:6300/` | OK | |
| `http://127.0.0.1:6399` | `'check' returned an error: FetchError: request to http://127.0.0.1:6399/check failed, reason: connect ECONNREFUSED 127.0.0.1:6399` | 7.2 s |
| `https://127.0.0.1:6300` | `… reason: write EPROTO …:error:0A00010B:SSL routines:tls_validate_record_header:wrong version number:…` | 7.3 s |
| `http://127.0.0.1:6300/api` | `Error: Failed Proof Server response: url="http://127.0.0.1:6300/api/check", code="404", status="Not Found"` | 0.1 s |
| `http://proof-server.invalid:6300` | `… reason: getaddrinfo ENOTFOUND proof-server.invalid` (plus the midnight-js `unencrypted http://` warning) | 10.2 s |
| `127.0.0.1:6300` | `TypeError: Invalid URL` (code `ERR_INVALID_URL`) | at construction |
| `localhost:6300` | `Invalid protocol scheme: 'localhost:'. Allowable schemes are one of: http:,https:` | at construction |
| `{ timeout: 200 }` | `'prove' returned an error: AbortError: The user aborted a request.` (`/check` passed) | 7.4 s |
| zk-config directory without `keys/` | `ENOENT: no such file or directory, open '<dir>/keys/increment.verifier'` | 0.1 s |
| zk-config directory with `keys/` but no `zkir/` | `Failed Proof Server response: url="…/check", code="400", status="Bad Request"`; server body `bad input`; verbose log `Error in response: BadInput("couldn't find built-in key increment")` | 4.2 s |
| fake server, 429 | `… code="429", status="Too Many Requests"`; 1 request | 0.9 s |
| fake server, 500 | `… code="500", status="Internal Server Error"`; 4 requests, at +0, +1, +3 and +7 s | 7.2 s |
| fake server, connection dropped | `… reason: socket hang up`; 4 requests | 7.9 s |
| wallet → `http://127.0.0.1:6399` | `(FiberFailure) Wallet.Proving: Failed to prove transaction` / `[cause]: ClientError: Failed to prove transaction` / `[cause]: Error: 'prove' returned an error: (FiberFailure) ClientError: Failed to connect to Proof Server: Transport error (POST http://127.0.0.1:6399/prove)` | 3.8–4.0 s |
| wallet → fake 500 | innermost `ClientError: Failed to prove: internal error`; 1 request | 2.7 s |
| wallet → fake 429 | innermost `ClientError: Failed to prove: Job Queue full`; 1 request | 2.1 s |
| wallet → connection dropped | innermost `… Transport error (POST http://127.0.0.1:6333/prove)`; 1 request | 1.6 s |

`err.message` for every wallet case was only `(FiberFailure) Wallet.Proving: Failed to prove
transaction`. The reason is in `String(err)` (the printed cause chain).

## Server limits (captured requests replayed with curl)

| Server setting | Result |
|---|---|
| `JOB_CAPACITY=1`, `NUM_WORKERS=1`, 4 DUST proofs at once | 2 × `429 Job Queue full` within 14 ms, 2 × 200 (7.4 s, 13.8 s); log `Error in response: JobQueueFull` |
| `JOB_TIMEOUT=1`, DUST proof (normally 3.7 s) | `500 internal error` after 5.6 s. The log shows `proof created; verifying to make sure`, `proof ok`, then `Error in response: InternalError("failed to complete job")` |
| `JOB_TIMEOUT=1`, Counter proof (normally 0.8 s) | 200 in 0.96 s |
| `--memory=200m` and `96m` | DUST proof 200 (peak sampled 84.4 MiB) |
| `--memory=48m` | curl `(52) Empty reply from server` after 1.6 s; container exited 137, `OOMKilled=true`; later requests `connect ECONNREFUSED` |
| 8.0.3, the 8.1.0 client's `/check`, Counter `/prove` and DUST `/prove` | 200, 200, 200 |
| 8.1.3, same | 200, 200, 200 |
| garbage body `hello` to `/prove` and `/check` | `400 expected header tag 'midnight:(proof-preimage-versioned,option(proving-data),option(fr-bls)):', got 'hello'` (and the `wrapped-ir` tag for `/check`) |
| `OPTIONS /prove` with `Origin: http://localhost:5173` | 200, `access-control-allow-origin: http://localhost:5173` |

On a fresh chain, deploy and `increment` both succeeded through 8.1.3, with midnight-js and the
wallet both proving there (6 `POST /prove` in its log).

One unrelated lead turned up. After the shielded mint sent a custom token to the genesis wallet,
every later Counter call on that chain was rejected with `1010: Invalid Transaction: Custom
error: 117` (`Malformed.NotNormalized`; node log `Transaction Error: Malformed(NotNormalized)`),
whichever proof server was used. A fresh chain cleared it. Not investigated further; it looks
like wallet balancing with a custom shielded token in the wallet (compare [servicedesk#194](https://github.com/midnightntwrk/servicedesk/issues/194)).

## The checker

The test payloads are the Counter `/check` (213 B, SHA-256 `216c1ab1…3868`) and `/prove`
(15 689 B, `83f9014a…eb57`) captured above, gzip and base64 in the script. They carry the proof
preimage and the circuit's keys and ZKIR. The circuit has no witnesses, and the preimage comes
from a local test chain.

| Target | Result | Exit |
|---|---|---|
| 8.1.3, the Remediation 1 command exactly (named volume seeded from the cache, verbose, restart policy) | all OK; test `/check` 19 ms, `/prove` 0.9 s | 0 |
| 8.1.0 (`midnight-local-dev` proof server) | Version `WARN` (8.1.0 vs 8.1.3), test proof OK; other containers listed as one `INFO` line each | 0 |
| 8.0.3 | Version `WARN`, test `/prove` 2.4 s OK, logging `WARN` | 0 |
| `localhost:6300` / `127.0.0.1:6300` | URL `FAIL` with the midnight-js error text | 2 |
| `http://127.0.0.1:6300/api` | URL path `WARN`, `/health` 404 `FAIL` blamed on the path | 2 |
| `https://127.0.0.1:6300` | `EPROTO … wrong version number` `FAIL` | 2 |
| cold container (downloading) | `/health` `ECONNRESET` `FAIL`; container "downloading keys (file, bytes)" `FAIL`; key cache `WARN` | 2 |
| array command and `MIDNIGHT_PROOF_SERVER_PORT=7000` | ports "6312->6300; listens on 7000" `FAIL`; command "-v ignored" `WARN`; logging `WARN` | 2 |
| fake 429 / 500 / 400 / drop | test `/check` `FAIL` with queue full / internal error / rejected / connection closed | 2 |
| container that gave up downloading (exited 1) | `/health` `ECONNREFUSED` `FAIL`; state "exited 1, key download failed" `FAIL` quoting the `Failed to fetch data …` line | 2 |
| a port nothing publishes, 10 proof-server containers | `ECONNREFUSED` `FAIL`; "no container publishes :6399" `FAIL` naming the published ports; every container checked: one exited 137 `OOMKilled` `FAIL`, one downloading `FAIL` | 2 |

Not tested: the Docker daemon being down (it would have stopped the test network). Also not
tested: Windows, Linux without Docker Desktop (the connection-reset vs refused split may differ
there), Podman, and a remote proof server behind TLS.

## Ledger 9: proof server 9.0.0 (2026-11-08 and 2026-11-09)

Source compared at midnight-ledger `proof-server-9.0.0` (`31c90b8bac8cc841bf94a741f0ec410511f85e32`) and `proof-server-8.1.3`
(`c85535d0ff8e`), then both images run side by side on Docker Desktop (8 GB), ports 16300 and 16301.

| What | 8.1.3 | 9.0.0 |
| --- | --- | --- |
| `--job-capacity` default (`proof-server/src/main.rs`) | 0, unlimited | 10 |
| `/ready` `jobCapacity` | 0 | 10 |
| `/proof-versions` | `["V2"]` | `["V2", "V3"]` |
| 400 body | `bad input` | ``bad input: `<reason>` `` |
| 14 proofs sent at once | 14 × 200 | 12 × 200, 2 × `429 Job Queue full` |
| `/k` with a 0.31.1 build (ZKIR v2) | number | number |
| `/k` with a 0.36.0 build (ZKIR v3) | `400 Unsupported ZKIR version` | number |
| `/k` with a 0.31.1 `--feature-zkir-v3` build (tag `ir-source[v3]`) | `400 Unsupported ZKIR version` | ``400 Unsupported ZKIR tag: 'ir-source[v3]'`` |
| unreadable payload | `400 expected header tag …` | same |
| the checker's ledger 8 `/check` and `/prove` fixture (midnight-js 4.1.1) | 200 | 200 |

The wallet SDK 2.0.0 prover client is published as `@midnightntwrk/wallet-sdk-prover-client`
2.0.0 (installed with `@midnightntwrk/wallet-sdk` 2.0.0, Nov 7); 1.2.x was `@midnight-ntwrk/…`.

Unchanged: port 6300, 2 workers, job timeout 600 s, `no_fetch_params`.

midnight-js 5.0.0's proof provider, run with its own `fetch-retry` and `atProviderMethod` against a
stand-in server: an HTTP error comes back directly as
`ProofServerError: Failed Proof Server response: url=…, code="400|404|429", status=…`; no answer
gives, after about 7 s of retries, `ProviderFailedError: proveTx rejected the transaction
(circuit '…')` with causes `ProofServerError: Proof Server request failed` → `TypeError: fetch
failed` → `connect ECONNREFUSED` / `getaddrinfo ENOTFOUND` / `wrong version number` /
`TimeoutError`. 500 and 503 are retried (3 retries, 1, 2 and 4 s); the default timeout is 300000 ms.

The checker after the 9.0.0 changes (direction-aware version row, default capacity per major):

| Server | `--network` | Result |
| --- | --- | --- |
| 9.0.0 | mainnet (2026-11-08) | OK, exit 0, "10 (default)" |
| 8.1.3 | preprod (2026-11-08, Preprod still on 8.1.3) | OK, exit 0 |
| 9.0.0 | preprod (2026-11-08) | WARN (newer major), exit 0 |
| 8.1.3 | mainnet (2026-11-08) | FAIL (older major, can't read ZKIR v3), exit 2 |
| 9.0.0 | preprod (2026-11-09, matrix now 9.0.0) | OK, exit 0; test `/prove` 2.3 s |

On 2026-11-09 a fresh 9.0.0 container on the `midnight-zk-params` volume that 8.x had filled still
downloaded keys (`zswap/10/output.prover` …) before listening; the checker reported `read
ECONNRESET` and "downloading keys" until it did, under a minute.

Memory on Preview (Nov 7–8, proof server 9.0.0 in Docker Desktop with 8 GB, Compact 0.36.0 builds of
test contracts, peaks from `docker stats` while each circuit proved): prover keys
secp256k1 222 MB, P256 172 MB, Ed25519 227 MB, a `sha512` circuit 180 MB; proof server peaks 3.3 to
6.17 GB on an 8 GB Docker.

## Proof server 9.0.2 (2026-12-02)

The support matrix lists 9.0.2 on every network. `docker image inspect midnightntwrk/proof-server:9.0.2`
(amd64, Docker Desktop 28.0.4, macOS):

- Entrypoint: a bash script named `proof-server-entrypoint` that sets `PORT` (default 6300) and
  `MIDNIGHT_PROOF_SERVER_PORT` (default `$PORT`), then runs `midnight-proof-server "$@"` when the
  first argument is empty or a flag, `bash -c "$*"` when it is one string with spaces, and the
  arguments as a command otherwise. `Cmd` is empty. midnight-ledger `flake.nix` at
  `proof-server-9.0.2` (`055e413`) has the same script, with a comment that it replaced the old
  `bash -c` entrypoint so `docker run <image> -v` reaches the server.
- Env: `PORT=6300`, `MIDNIGHT_PP=/var/cache/midnight/zk-params`. 8.x and 9.0.0 kept the keys in
  `/.cache/midnight` (`HOME=/`).

Runs on host ports 16302 to 16312:

| Started with | Result |
| --- | --- |
| `-v`, volume on `/var/cache/midnight`, empty volume | listening after 9 s; DEBUG lines in the log; `/version` `9.0.2`, `/proof-versions` `["V2", "V3"]`, `/ready` capacity 10; the volume holds 18 files, 32.6 MB: `bls_midnight_2p10` to `2p15`, `zswap/10/{spend,output,sign}` and `dust/10/spend`, each `.prover`, `.verifier`, `.bzkir` |
| the same volume, restarted, no flag | listening after 1 s, no `Fetching` line |
| `--port 7000`, `-p 16303:7000` | `listening on: 0.0.0.0:7000`; `/version` answers on 16303 |
| no flag, no volume | runs; keys inside the container |
| volume on the old `/.cache/midnight` | runs; keys go to `/var/cache/midnight/zk-params`, inside the container, not the volume |
| 9.0.0 with `midnight-proof-server -v` (for contrast) | runs, not verbose: the 9.0.0 `bash -c` entrypoint drops `-v` |

The checker before this change, against the `-v` container: `Container … logging  not verbose  WARN`,
and its key-cache and download fixes told users to mount `/.cache/midnight`. After the change it reads
verbose logging from `MIDNIGHT_PROOF_SERVER_VERBOSE`, from `-v` in the command when the entrypoint passes
arguments on, or from DEBUG lines in the log; it suggests the volume path from the image's `MIDNIGHT_PP`;
and it counts a volume as a key cache only if it covers `MIDNIGHT_PP` when the image sets it. The five
cases above, rerun: `-v` verbose OK and cache OK; no volume WARN with `-v midnight-zk-params:/var/cache/midnight`;
old path WARN `volume on /.cache/midnight, keys go to /var/cache/midnight/zk-params`; 9.0.0 still WARN for the
dropped `-v`. The test `/check` and `/prove` (the 0.31.1 Counter, ZKIR v2) still pass on 9.0.2: 200 in 32 ms
and 2.0 s.

Clients, read from the published packages:

- midnight-js 5.0.1 `@midnight-ntwrk/midnight-js-http-client-proof-provider`: `DEFAULT_TIMEOUT = 300000`,
  `fetch-retry` with 3 retries on 500 and 503 (`2 ** attempt * 1_000`). `httpClientProofProvider({ url,
  zkConfigProvider, timeout })` is the main form and the positional one is deprecated. A per-call
  `proveTxConfig.timeout` is honoured (midnight-js#974, closed). The key-material resolver now raises
  `ZkArtifactIntegrityError` and failed fetches, and still returns `undefined` for other errors from a flat
  provider, so a missing file still sends `/check` without the IR (midnight-js#781, open).
- wallet SDK 2.0.1 depends on `@midnight-ntwrk/wallet-sdk-prover-client` 2.0.1. Its `HttpProverClient`
  retries a refusal or unreadable reply with status 429 or 502 to 504, on an exponential schedule from 1 s,
  at least every 10 s, jittered, for up to 5 minutes; keeps at most `maxConcurrentRequests` (default 10)
  requests at the server; gives up on a request after 10 minutes without a reply
  (`the Proof Server did not answer within 10 minutes`); and reports a refusal as
  `Failed to prove: <body>`. 1.2.3 effectively did not retry.
