---
title: "Contract circuits that move NIGHT fail on Mainnet"
when_to_use: "A contract call that takes NIGHT from the caller or pays NIGHT out of the contract works on Preview, Preprod or a local network and fails on Mainnet with Wallet.InsufficientFunds or Custom error: 194, because Mainnet wallets funded through cNIGHT have DUST but no NIGHT on Midnight."
audience: "developers support-agents"
owner: "mn-servicedesk"
compiled: "2026-10-19"
last_reviewed: "2026-12-02"
error_strings:
  - "balanceTx rejected the transaction"
  - "submitTx rejected the transaction"
  - "Wallet.InsufficientFunds: Insufficient funds"
  - "Custom error: 194"
review_when:
  - "The cNIGHT-to-mNIGHT bridge turns on for Mainnet, or native mNIGHT launches: this runbook stops applying. Re-read the ledger 9 notes and the networks page, then retire or rewrite it."
  - "midnight-js changes how it wraps a provider failure (ProviderFailedError), or the wallet SDK renames InsufficientFunds: rerun scripts/no-night.test.ts and re-check the Symptom table and the checker's --error rules."
  - "The node renumbers its error codes: re-check 194."
---

# Runbook: Contract circuits that move NIGHT fail on Mainnet

A contract that works on Preview, Preprod or a local network fails on Mainnet in the circuits that move NIGHT, the native token. Taking NIGHT from the caller fails in the wallet; paying NIGHT out of the contract is rejected by the node with `Custom error: 194`. The contract isn't wrong: on Mainnet, NIGHT is held on Cardano as cNIGHT, which generates DUST on Midnight but puts no NIGHT there, so the wallet has none to pay in and the contract none to pay out. Find the circuits with one read-only script, and keep them off Mainnet until NIGHT can move there.

Each fact is in Key identifiers with its source. A claim marked **measured**, **reported**, **inferred** or **not tested** has none, so trust it less.

## Symptom

Happens on Mainnet only, where wallets have no NIGHT. The messages below are **measured** on a local ledger 9 network set up the same way (node 2.1.101) with midnight-js 5.0.1 and `@midnightntwrk/wallet-sdk` 2.0.1 (its unshielded wallet is 4.0.1), from a wallet that had DUST and no NIGHT; the notes under Reference material record the run. Print the error with its causes, `for (let e: unknown = err; e instanceof Error; e = e.cause) console.log(e.message)`, since the reason is never on the first line.

| If you see | Go to |
|---|---|
| `ProviderFailedError: balanceTx rejected the transaction (circuit '<name>')`, with `Wallet.InsufficientFunds: Insufficient funds` on its cause. About a second after the call, nothing submitted | Diagnose 1, 2 |
| `ProviderFailedError: submitTx rejected the transaction (circuit '<name>')`, with `SubmissionError: Transaction submission error` under it and `RpcError: 1010: Invalid Transaction: Custom error: 194` four causes down. A few seconds in, after proving | Diagnose 1, 2 |
| A circuit that checks the contract's NIGHT (`unshieldedBalance(nativeToken())` and its comparisons) takes its "no NIGHT" branch, often an `assert` with the contract's own message (**inferred**, not run) | Diagnose 2 |

Neither failure is charged: the receive never leaves the wallet, and the node rejects the send before it reaches a block (**measured** on the local network: the wallet's DUST kept growing through both). midnight-js redacts the causes, so they don't carry the token type (**measured**: every cause serializes as `{}`); the circuit name in the first line, checked against the contract (Diagnose 2), decides. A browser wallet's wording may differ (**not tested**): ask for the browser console output.

When a NIGHT step comes first, everything after it is blocked too: in midnight-examples' `private-party` no guest can `checkIn`, so `claimFees` has nothing to claim (**inferred** from the code).

### Not this runbook

- **`Insufficient Funds: could not balance dust`** (capital F): the wallet is short of DUST for the fee. Wait for DUST to generate; if it stopped, see [cNIGHT→DUST duplicate registrations](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/cnight-dust-duplicate-registration-runbook/cnight-dust-duplicate-registration-runbook.md).
- **The same errors on Preview or Preprod:** for `Wallet.InsufficientFunds`, the paying wallet has too little tNIGHT: send tNIGHT to its unshielded address from the [Preprod faucet](https://midnight-tmnight-preprod.nethermind.dev/) or the [Preview faucet](https://midnight-tmnight-preview.nethermind.dev/). For 194, the contract holds too little: fund it by calling the circuit that pays tNIGHT into it, then retry. A wallet top-up won't help.
- **`Insufficient funds` from a circuit that uses `receiveShielded` or `sendShielded`:** same words, from the shielded wallet. It's short of that shielded token; NIGHT is unshielded, and the checker doesn't scan shielded calls.
- **Either error from a circuit the checker (Diagnose 2) lists as moving a token the contract mints** (`tokenType(…)`, `mintUnshieldedToken(…)`): the paying wallet, or for a send the contract, holds too little of that token, on any network. The contract's own code decides how that token gets there (usually a mint circuit); call it first, then retry.
- **Any other `Custom error: N`:** see [Node rejection codes](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/node-1010-custom-error-runbook/node-1010-custom-error-runbook.md).

## Root cause

NIGHT's token type is 32 zero bytes, what the standard library's `nativeToken()` returns (`default<Bytes<32>>` and `pad(32, "")` are the same value). A contract moves it with `receiveUnshielded(color, amount)`, paid by the caller's wallet when it balances the transaction, and `sendUnshielded(color, amount, recipient)`, paid out of what the contract holds.

On Mainnet most NIGHT is held on Cardano as cNIGHT. Registering it generates DUST on Midnight, which pays fees, but puts no NIGHT in the wallet on Midnight, and the ledger 9 upgrade didn't turn on the cNIGHT-to-mNIGHT bridge. So:

1. **A NIGHT receive fails in the wallet.** midnight-js proves the call and asks the wallet to balance it; the unshielded wallet has no NIGHT coins and throws `Wallet.InsufficientFunds`.
2. **A NIGHT send is rejected by the node.** Applying the call takes the NIGHT out of the contract's balance, which goes below zero: `BalanceCheckOutOfBounds`, code 194 (**measured**: the same send succeeded once the contract held NIGHT). Who calls doesn't matter (**measured**: a wallet with NIGHT got the same 194), because the contract's balance is what's checked.
3. **A NIGHT balance check reads 0** (**inferred**).

On test networks wallets get tNIGHT from a faucet, so the same circuits work there (**measured**: with NIGHT in the wallet and then in the contract, both calls succeeded).

## Before you start

- **You need** Node for the checker (tested on Node 24), and the contract, as source or compiled. If the team can't share it, ask them to run Diagnose 2 and paste the output.
- **Safety.** The checker reads files and pasted text only. Remediation changes the DApp or the contract a team deploys; nothing here signs or submits on a public network. The reproduction in Remediation 4 submits on a local network only.

## Diagnose

1. **Check the network.** On Preview or Preprod this is a wallet or contract short of tNIGHT (see Not this runbook). On Mainnet, go on.

2. **Run the checker on the contract.** Give it the compiled contract (the directory holding `contract/index.js`), which is what's deployed and includes imported modules, or a `.compact` file or directory:

   It only reads files; read it before running it.

   ```sh
   curl -fsSL -o check-night-usage.mjs \
     https://raw.githubusercontent.com/midnightntwrk/servicedesk/main/runbooks/contract-native-night-mainnet-runbook/scripts/check-night-usage.mjs
   node check-night-usage.mjs contract/managed/my-contract      # compiled
   node check-night-usage.mjs contract/my-contract.compact      # source
   ```

   It lists each exported circuit that moves NIGHT, as a receive, a send or a balance check, with the call and its line, sorted by where the token type comes from: **certain** (`nativeToken()`, `default<Bytes<32>>`, `pad(32, "")`, directly or through a constant or helper), **possible** (a circuit parameter, ledger field or witness that could hold NIGHT: check what the contract is deployed or called with), or not NIGHT (`tokenType(…)` or `mintUnshieldedToken(…)`, a token the contract mints). Exit 2 means a circuit certainly moves NIGHT, 3 only possible uses or an import it couldn't follow (scan the compiled contract instead), 0 none, 1 it couldn't run. On midnight-examples' `token-transfers` it lists `receiveNightTokens` (receive) and `sendNightTokensToUser` (send) and exits 2.

   (**measured** on `token-transfers` at midnight-examples `8603247`.)

   If the circuit in the error's first line is listed as a NIGHT receive or send, and the network is Mainnet, it's this runbook.

3. **Or paste the error.** `--error` reads the printed message chain on stdin and says whether it's this runbook:

   ```sh
   node check-night-usage.mjs --error - --network mainnet < error.txt
   ```

   Exit 2 means this runbook, 3 that it could be and names what decides it, 0 not this runbook with where to go instead. midnight-js 5 errors don't carry the token type, so on Mainnet they always give 3 and name the circuit: step 2 on that circuit decides. Exit 2 only comes from a midnight-js 4 `tokenType`.

4. **Without the script:** `grep -rnE --include='*.compact' 'receiveUnshielded|sendUnshielded|unshieldedBalance' .`, then check each call's first argument for NIGHT's token type or a value that can hold it.

## Remediation

1. **For a DApp's user: nothing to fix on their side.** The DApp's NIGHT feature can't work on Mainnet now, and the failed call cost nothing. More DUST won't help (**measured** on a local network: the wallet had DUST and both calls still failed, uncharged).

2. **Hide the NIGHT circuits on Mainnet in the DApp,** with a message that says why, and keep them on Preview and Preprod:

   ```ts
   // the networkId the DApp passes in providers.config; list the networks where NIGHT is known
   // to move (midnight-examples' config uses these ids), so an unknown id stays off
   const nightPaymentsWork = ['preview', 'preprod', 'undeployed'].includes(config.networkId);
   ```

   *Trade-off:* the feature is missing on Mainnet, and nothing published says whether a contract deployed now will work unchanged once NIGHT can move there.

3. **Leave them out of the Mainnet build,** or, where the circuit only needs some token to move (a ticket, a receipt), use one the contract mints with `mintUnshieldedToken`; those don't depend on the bridge (**inferred**: not run on Mainnet). Run the checker on the compiled Mainnet contract first and expect exit 0.

   *Trade-off:* a second contract to maintain, and a minted token carries none of NIGHT's value, so it can't replace a real payment.

4. **Before any Mainnet launch,** run the checker on every contract, then call each NIGHT circuit on a local network from a wallet that has DUST but no NIGHT, the Mainnet position. [`scripts/no-night.test.ts`](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-native-night-mainnet-runbook/scripts/no-night.test.ts) does this for `token-transfers`; its header says how to run it.

   *Trade-off:* it needs a local network and a few minutes of DUST generation.

## Confirm fixed

- On Mainnet, the DApp no longer offers the NIGHT circuits, or the deployed contract's compiled output makes the checker exit 0.
- Every other circuit still works on Mainnet, and the NIGHT circuits still work on Preview or Preprod.

## Stop and escalate

Open an issue at the [servicedesk front door](https://github.com/midnightntwrk/servicedesk/issues/new/choose) when:

- A circuit the checker lists as moving no unshielded token, and that uses no shielded token either, or one whose minted token the contract or wallet does hold, fails on Mainnet with either error.
- A NIGHT circuit fails the same way on Preview or Preprod with tNIGHT in the paying wallet and, for a send, in the contract.
- NIGHT is announced as spendable on Midnight Mainnet and a NIGHT circuit still fails.
- A source in Key identifiers disagrees with its row and no step covers that.

Include the network, the checker's output on the deployed contract, and the printed message chain. Remove any seed, key or token first.

## Key identifiers

Each row names a public source and text it must contain: a repo file (`github:`), a published package file (`npm:`), or an issue's state (`issue:`). [check-runbook.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/authoring/check-runbook.mjs) tests every row daily against each source's newest version, or the npm version a row pins. For your installed version, look under `node_modules/<package>/<path>`. If a source disagrees with a row, the source is right.

| Fact this runbook relies on | Source of truth | Must contain |
|---|---|---|
| The ledger 9 upgrade left the bridge off on Mainnet | `github:midnightntwrk/midnight-docs/docs/relnotes/ledger-9.mdx` | `doesn't turn on the cNIGHT to mNIGHT protocol token bridge on Mainnet` |
| Mainnet NIGHT is held on Cardano | `github:midnightntwrk/midnight-docs/docs/guides/networks-and-environments.mdx` | `Today most NIGHT is held on Cardano as cNIGHT` |
| The docs' own NIGHT example fails on Mainnet | `github:midnightntwrk/midnight-docs/docs/tokens/overview.mdx` | `but it fails on Mainnet` |
| NIGHT's token type, and the circuits that move unshielded tokens | `github:LFDT-Minokawa/compact/compiler/ledger-9/standard-library.compact` | `export circuit nativeToken(): Bytes<32>` `export circuit receiveUnshielded(color: Bytes<32>, amount: Uint<128>): []` `export circuit sendUnshielded(color: Bytes<32>, amount: Uint<128>, recipient: Either<ContractAddress, UserAddress>): []` |
| 194 is the contract balance check on node 2.x | `github:midnightntwrk/midnight-node/ledger/src/ledger_9/types.rs` | `InvalidError::BalanceCheckOutOfBounds => 194,` |
| midnight-js names the failing step, and the circuit | `npm:@midnight-ntwrk/midnight-js-contracts@5.0.1/dist/index.js` | `rejected the transaction` `atProviderMethod('balanceTx'` `atProviderMethod('submitTx'` |
| The unshielded wallet's error | `npm:@midnightntwrk/wallet-sdk-unshielded-wallet@4.0.1/dist/v2/WalletError.js` | `TaggedError('Wallet.InsufficientFunds')` |

## Reference material

- **Scripts:** [check-night-usage.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-native-night-mainnet-runbook/scripts/check-night-usage.mjs), the checker, with its offline test [test-check-night-usage.mjs](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-native-night-mainnet-runbook/scripts/test-check-night-usage.mjs); [no-night.test.ts](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-native-night-mainnet-runbook/scripts/no-night.test.ts), the local reproduction.
- **Measurements:** the runs, the 2026 Mainnet sample (no NIGHT moved in 2,826 user transactions) and the checker's fixtures are in [check-night-usage.NOTES.md](https://github.com/midnightntwrk/servicedesk/blob/main/runbooks/contract-native-night-mainnet-runbook/scripts/check-night-usage.NOTES.md).
- **Examples that move NIGHT** (midnight-examples): `token-transfers` (`receiveNightTokens`, `sendNightTokensToUser`), `private-party` (`checkIn`, `claimFees`), `silent-auction` (`receiveTokens`, `revealWin`, `claimWin`). The docs' private-party tutorial takes its entry fee in NIGHT the same way.
- **Docs:** [Networks and environments](https://docs.midnight.network/guides/networks-and-environments), "Funding and transaction cost"; [ledger 9 upgrade notes](https://docs.midnight.network/relnotes/ledger-9); [tokens overview](https://docs.midnight.network/tokens/overview).
