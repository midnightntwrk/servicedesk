---
title: "Compact compile fails at the proving keys"
when_to_use: "compact compile gets to `Compiling N circuits:` and stops with `Exception: zkir returned a non-zero exit status N`, or sits on that line: zkir, the key generator, was stopped by a CPU without ADX, too little memory, a parameter download that failed or a damaged cached file, a known panic, or a broken install."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-10-17"
last_reviewed: "2026-12-02"
error_strings:
  - "zkir returned a non-zero exit status"
  - "Failed to fetch data from"
  - "Hash mismatch in data stored at"
  - "compiler toolchain was terminated by a signal"
  - "ZKIR not found; skipping final circuit compilation"
  - "to an AssignedBounded less than 2^"
  - "ZkStdLibArch must enable jubjub"
  - "exec: zkir-v3: not found"
  - "Unsupported test_eq: JubjubScalar"
  - "cannot convert JubjubPoint to"
review_when:
  - "A Compact toolchain release changes zkir: rerun the panic contracts and a fresh-cache compile (scripts/check-zkir-crash.NOTES.md says how), and check that PARAM_SHA256 is still in the new zkir-v3."
  - "zkir gets an ADX-free build or names ADX in its error: rewrite Root cause 1 and Remediation 1."
  - "The parameter host or its User-Agent rule changes: rerun the checker's download test."
---

# Runbook: Compact compile fails at the proving keys

`compact compile` prints `Compiling N circuits:` and then stops with `Exception: zkir returned a non-zero exit status N`, or sits on that line. The contract compiled; zkir, which writes each circuit's keys, failed. The number says why. Run the checker on the compile's output, on the machine where it ran: it names the cause and the fix.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**, **inferred** or **not tested** has none, so trust it less.

## Symptom

In every row but the last two, `compact compile` exits 255 (**measured**). The number, and the line before it, tell the causes apart:

| If you see | Go to |
|---|---|
| `exit status -4`, nothing before it | Diagnose 1, Remediation 1 |
| `exit status -9`, nothing before it | Diagnose 1, Remediation 2 |
| `exit status 1` after `Error: Failed to fetch data from https://…/bls_midnight_2p<k> after 3 attempts. Giving up.` | Diagnose 1, Remediation 3 |
| `exit status 1` after `Error: Hash mismatch in data stored at …/bls_midnight_2p<k>` | Diagnose 1, Remediation 3 |
| `exit status 101` after `thread 'main' (…) panicked at …` | Diagnose 1, Remediation 4 |
| `Caused by: compiler toolchain was terminated by a signal` (`compact` exits 1), or `Warning: ZKIR not found; skipping final circuit compilation.` and exit 0 with no `keys/` | Diagnose 1, Remediation 2 or 5 |
| `Compiling N circuits:` and nothing for many minutes | Diagnose 2 |

A failure leaves 0-byte or no keys, and an older `contract/index.js` isn't deleted, so it can sit beside them (**measured**).

### Not this runbook

- **`Exception: <file> line N char M:` with no `Compiling N circuits:` line:** the compiler rejected the contract. See [Compact compile errors](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-ai-generated-compile-errors-runbook/compact-ai-generated-compile-errors-runbook.md).
- **`Internal error (please report)`:** a compiler bug before zkir. Open an issue at [LFDT-Minokawa/compact](https://github.com/LFDT-Minokawa/compact/issues).
- **`Failed to fetch data … Giving up.` from a deploy or a circuit call:** same files, from the proof server. See [Proof server and proving failures](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/proof-server-proving-failures-runbook/proof-server-proving-failures-runbook.md).
- **`Version mismatch: compiled code expects …`, or `Usage: compactc.bin <flag> ...` from `--feature-zkir-v3`:** see [Toolchain mismatch](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/toolchain-version-mismatch-runbook/toolchain-version-mismatch-runbook.md).
- **`exec: zkir-v3: not found` (127), `Unsupported test_eq: JubjubScalar` (#757) or `cannot convert JubjubPoint to "Native"` (#280):** these come only from toolchains before 0.36 with `--feature-zkir-v3`. Upgrade with the toolchain mismatch runbook; the checker still names them. -4, -9 and status 1 are this runbook on any version.

## Root cause

After its own passes, the compiler runs `zkir-v3 compile-many` once. For each circuit zkir loads the public parameters for its size, `bls_midnight_2p<k>` for up to 2^k rows, and writes the keys. The status is zkir's exit code, or minus the signal that killed it.

1. **-4, the CPU has no ADX.** zkir's arithmetic uses `adcx`/`adox` with no fallback and stops with SIGILL without them (**measured** under QEMU CPU models on 0.31.1 to 0.35.0, and with `objdump` in 0.36.1 and 0.37.0). No ADX: Intel Core and Xeon before Broadwell, Atom-class Celeron and Pentium up to Tremont (N4020, N5105), AMD before Zen, and VMs on a generic CPU model such as `kvm64` or Proxmox's default `x86-64-v2-AES` (**inferred** from the level definitions). arm64 builds aren't affected (**inferred**: ADX is x86 only).
2. **-9, out of memory.** The out-of-memory killer, or a CI time limit, stops zkir. Its peak grows with the largest circuit (**measured** on 0.31.1): k=5, 14 MB; k=16, 705 MB; k=19, 2.8 GB. With less memory still, the compiler itself is killed instead: `compiler toolchain was terminated by a signal` (**measured**: below about 230 MB on 0.31.1; at 400 MB with a k=15 circuit on 0.37.0, where 450 MB gave -9).
3. **1, the parameters didn't download, or the cached copy is damaged.** Each file is downloaded once from `srs.midnight.network` (or `MIDNIGHT_PARAM_SOURCE`) into `$MIDNIGHT_PP`, else `$XDG_CACHE_HOME/midnight/zk-params`, else `~/.cache/midnight/zk-params`, and its SHA-256 checked against a table in zkir; a mismatch stops it without a new download. zkir uses `HTTPS_PROXY` and doesn't resume a partial `.bls_midnight_2p<k>.*` file. Size is 192 × 2^k + 388 bytes: k=19 is 96 MB (**measured**).
4. **101, a zkir panic.** `Trying to convert Fq(0x…) to an AssignedBounded less than 2^N!` is [#299](https://github.com/LFDT-Minokawa/compact/issues/299): a compile-time constant cast to a `Uint` it doesn't fit, such as `((255 as Uint<8>) + (1 as Uint<8>)) as Uint<8>` (**measured**: still panics on 0.36.1 and 0.37.0). `ZkStdLibArch must enable jubjub` is #616, a `JubjubScalar` cast, fixed in 0.36.1. Any other panic, apart from the older ones under Not this runbook, is a new bug.
5. **A broken install.** A cut-short unpack leaves `compactc.bin` truncated (it crashes even with `--skip-zk`) or `zkir-v3` missing; `compact update <version>` then only says `already installed` (**measured**).
6. **Hangs in a Linux container on a Mac.** A k=16 contract built in 149 s natively and never finished in Docker Desktop's Linux build (**measured** on 0.31.1 on an Intel Mac; cause unknown, Apple Silicon not tested).

## Before you start

- **You need** the compile's output (`2>&1 | tee compile.log`), its output directory, Node 20 or later, and a shell where the compile ran (machine, VM, container or CI job).
- **Safety.** The checker reads files and system information, and downloads one 768 KB parameter file from the host to test the network (`--offline` skips it). It signs nothing and changes nothing. Remediation 5 deletes a toolchain version; check the path first.

## Diagnose

1. **Run the checker where the compile ran, with the same environment variables** (`MIDNIGHT_PP`, `XDG_CACHE_HOME`, `MIDNIGHT_PARAM_SOURCE`, `COMPACT_DIRECTORY`). It changes nothing; read it before running it.

   ```sh
   curl -fsSL -o check-zkir-crash.mjs \
     https://raw.githubusercontent.com/midnightntwrk/servicedesk/main/runbooks/compact-zkir-keygen-failures-runbook/scripts/check-zkir-crash.mjs
   cv=$(compact compile --version | cut -d" " -f1)   # or the version given with +<version>
   node check-zkir-crash.mjs --log compile.log --out <output-dir> --compiler "$cv"
   node check-zkir-crash.mjs --machine --compiler "$cv"     # no compile output: machine checks only
   ```

   It reports the machine, install, cache, download test and keys, then `Known cause:` with the fix. Add `--directory <dir>` if you compile with `compact --directory`. Exit 0: known cause or no failure; 2: none known, go to Stop and escalate; 1: couldn't run.

   **By hand:** `grep -o -w -m1 adx /proc/cpuinfo` (Linux) or `sysctl -n machdep.cpu.leaf7_features | grep -o -w ADX` (Intel Mac) prints the flag if present. In a container, `cat /sys/fs/cgroup/memory.max` and `grep oom_kill /sys/fs/cgroup/memory.events`.

2. **A compile that sits on `Compiling N circuits:`.** A growing `.bls_midnight_2p<k>.*` file in the cache means a download (Remediation 3). Otherwise it's key generation, which takes minutes (**measured**: k=19 took 38 min on a 4-core laptop); in a Linux container on a Mac, Remediation 6.

## Remediation

1. **No ADX (-4).** In a VM, give it the host's CPU model (Proxmox CPU type `host`, which blocks live migration to hosts with a different CPU; libvirt `<cpu mode='host-passthrough'/>`, QEMU `-cpu host`) and run `--machine` inside it again. On hardware without ADX, compile on a machine that has it and use that whole output directory. On Apple Silicon, use an arm64 image, not `--platform linux/amd64`.

   *Trade-off:* meanwhile `--skip-zk` still writes `contract/` for the simulator, but nothing can deploy or prove without keys.

2. **Out of memory (-9).** Give the compile more memory than its largest circuit needs (Root cause 2): `docker run --memory 4g`, Docker Desktop's memory setting, or a bigger CI runner.

   *Trade-off:* splitting the largest circuit lowers the peak but changes the contract and keys.

3. **Download failed (1, `Failed to fetch data`).** Fetch the named file with curl into the cache; zkir checks it when it finds it:

   ```sh
   k=11   # from the error: bls_midnight_2p<k>
   d="${MIDNIGHT_PP:-${XDG_CACHE_HOME:-$HOME/.cache}/midnight/zk-params}"
   mkdir -p "$d"
   curl -fL --retry 5 -C - -o "$d/bls_midnight_2p$k.part" "https://srs.midnight.network/bls_midnight_2p$k" \
     && mv "$d/bls_midnight_2p$k.part" "$d/bls_midnight_2p$k"
   ```

   If a `MIDNIGHT_PARAM_SOURCE` mirror failed, this fetches from srs instead. Offline: fetch elsewhere and copy it in. Behind a proxy, set `HTTPS_PROXY`. In CI, cache the directory. Stuck downloading: stop, fetch, recompile.

   **Damaged cache (`Hash mismatch`):** delete the file the error names, then compile again or fetch it as above.

   *Trade-off:* the file is downloaded again (k=22 is 768 MB); `--machine` confirms its hash.

4. **A panic (101).** For #299, find the `as Uint<…>` cast of a constant and keep the wider type or change the constant; a cast to a smaller `Uint` doesn't wrap, and the same cast on an argument or witness compiles. For #616, upgrade the toolchain to the networks' version and prove with the proof server version the support matrix gives (9.0.2 has the same fix, **reported** on #616). For any other panic, open an issue at [LFDT-Minokawa/compact](https://github.com/LFDT-Minokawa/compact/issues) with the smallest contract that does it, the version and the panic lines.

   *Trade-off:* #299's fix changes the circuit's logic; check the code meant what it now says. Upgrading changes every circuit's verifier keys: a deployed contract needs them inserted through its maintenance authority, or a new deployment (see [Recompiling a contract changes its verifier keys](https://docs.midnight.network/relnotes/ledger-9#recompiling-a-contract-changes-its-verifier-keys)).

5. **Broken install.** Remove that version and install it again. Its files are read-only, so `rm` needs `-f`; check the path is the version you compile with.

   ```sh
   v=0.0.0   # replace with the broken version
   rm -rf "${COMPACT_DIRECTORY:-$HOME/.compact}/versions/${v:?set v first}"
   compact update "$v" --no-set-default    # drop --no-set-default to make it the default
   ```

   If you compile with `compact --directory <dir>`, set `COMPACT_DIRECTORY=<dir>` first and pass `--directory <dir>` to `compact update`.

   *Trade-off:* a few minutes' download. A complete install still saying `ZKIR not found`: use `compact compile`, not `compactc.bin`.

6. **Stuck in a Linux container on a Mac.** Compile with the native macOS build and copy the output directory into the container.

   *Trade-off:* two installs to keep at one version.

## Confirm fixed

- The compile ends with exit 0, and every circuit has a non-empty `.prover` and `.verifier` in `keys/` (`find <output-dir>/keys -size 0` prints nothing).
- `contract/index.js` is as new as the files in `zkir/`.
- The checker on the new compile log prints no `Known cause:`.

Don't deploy an output with 0-byte keys or a `contract/` older than its `zkir/`.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- The checker exits 2: no known cause.
- -4 on a machine where the checker reports ADX, or -9 with memory well above Root cause 2's figure for that k.
- `Hash mismatch` comes back for a file freshly fetched with curl.
- A source in Key identifiers disagrees with its row and no step covers that.

Include the compile output, the checker's `--json` output, the version and, if shareable, the contract. Remove any token first.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| The compiler runs zkir-v3 once for all circuits and reports its exit status | `github:LFDT-Minokawa/compact/compiler/passes.ss` | `compile-many` `zkir returned a non-zero exit status` |
| With no zkir-v3, the compiler skips the keys and exits 0 | `github:LFDT-Minokawa/compact/compiler/passes.ss` | `Warning: ZKIR not found; skipping final circuit compilation.` |
| Parameters come from srs.midnight.network | `github:midnightntwrk/midnight-docs/docs/guides/local-proving.mdx` | `contacts one outside host, https://srs.midnight.network/` |
| The networks' toolchain | `github:midnightntwrk/midnight-docs/docs/relnotes/compact.mdx` | `run ledger 9 and use toolchain 0.36.1` |
| #616 is fixed in 0.36.1 | `github:midnightntwrk/midnight-docs/docs/relnotes/compact/toolchain-0.36.1.mdx` | `[Issue #616](https://github.com/LFDT-Minokawa/compact/issues/616)` |
| A recompile needs new verifier keys on a deployed contract | `github:midnightntwrk/midnight-docs/docs/relnotes/ledger-9.mdx` | `### Recompiling a contract changes its verifier keys` |
| The networks' proof server | `github:midnightntwrk/midnight-docs/docs/relnotes/support-matrix.mdx` | `\| Proof server                          \| 9.0.2     \|` |
| The constant-cast panic is unfixed | `issue:LFDT-Minokawa/compact#299` | `open` |
| No ADX-free zkir build | `issue:midnightntwrk/compact#42` | `open` |

## Reference material

- **Checker:** [check-zkir-crash.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-zkir-keygen-failures-runbook/scripts/check-zkir-crash.mjs), with its parameter hash table (`PARAM_SHA256`, the same in every zkir from 0.28.0 to 0.37.0) and its offline test [test-check-zkir-crash.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-zkir-keygen-failures-runbook/scripts/test-check-zkir-crash.mjs).
- **Measurements:** the reproductions of every cause, the memory and download figures and the panic runs per version are in [check-zkir-crash.NOTES.md](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/compact-zkir-keygen-failures-runbook/scripts/check-zkir-crash.NOTES.md).
- **Issues:** [midnightntwrk/compact#42](https://github.com/midnightntwrk/compact/issues/42) (ADX, traced with gdb), [LFDT-Minokawa/compact#299](https://github.com/LFDT-Minokawa/compact/issues/299), [#616](https://github.com/LFDT-Minokawa/compact/issues/616).
