// batch-deploy.ts — deploy a Compact contract whose verifier keys don't fit in one block.
//
// Strategy (see ../contract-batched-deploy-runbook.md):
//   1. Deploy the contract with as many circuits' verifier keys as fit in a block budget, taken in
//      priority/compiled order (it stops at the first circuit that doesn't fit).
//   2. Insert each remaining verifier key with a maintenance update (submitInsertVerifierKeyTx),
//      one tx at a time, signed by the contract maintenance authority (CMA) key.
//   3. Resumable: re-run with `contractAddress` and it inserts only the keys still missing on chain.
//
// WHERE THIS FILE GOES: copy it into the DApp repo that already builds `ContractProviders` for the
// contract (e.g. next to the code that calls `deployContract`). It only imports published
// @midnightntwrk packages, so no relative imports need fixing. Written against midnight-js 6.0.0
// (@midnightntwrk/midnight-js-contracts / -types / -protocol @ 6.0.0) for contracts compiled for
// ledger 9 with Compact 0.37 (runtime 0.22); it does not handle ledger 8 contracts.
//
// SAFETY: defaults to a dry run (prints the plan, submits nothing). Pass `execute: true` to submit.
// Keys are read only through YOUR local providers; nothing private is logged. The CMA signing key
// (and the initial private state, if any) is persisted to your private state provider BEFORE the
// deploy is submitted — back it up: without the key the remaining circuits can never be added.

import {
  createUnprovenDeployTx,
  type Ledger9ContractProviders,
  type Ledger9DeployTxOptionsBase,
  type Ledger9DeployTxOptionsWithPrivateState,
  submitInsertVerifierKeyTx,
  submitTx,
  TxFailedError,
  verifierKeysEqual
} from '@midnightntwrk/midnight-js-contracts';
import {
  type ContractAddress,
  ContractDeploy,
  ContractState as LedgerContractState,
  LedgerParameters,
  type PreBinding,
  type PreProof,
  type SignatureEnabled,
  signatureVerifyingKey,
  type SyntheticCost,
  Transaction
} from '@midnightntwrk/midnight-js-protocol/v9';
import { type CompiledContract, ContractExecutable } from '@midnightntwrk/midnight-js-protocol/v9/compact-js';
import type { Contract } from '@midnightntwrk/midnight-js-protocol/v9/compact-js/effect/Contract';
import { sampleSigningKey, type SigningKey } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { LedgerTransaction, type PrivateStateId, SucceedEntirely, type VerifierKey } from '@midnightntwrk/midnight-js-types';

type UnprovenTransaction = Transaction<SignatureEnabled, PreProof, PreBinding>;

/** Network limits the plan is checked against. Defaults: midnight-node res/<net>/ledger-parameters-config.json at node-2.1.101, the same on Mainnet, Preprod and Preview. */
export type BlockBudget = {
  readonly transactionByteLimit: bigint;
  readonly block: SyntheticCost;
  /**
   * Fraction of each block limit a single (unbalanced) tx may use. Default 0.6. A tx is weighted by its
   * largest normalized cost dimension, and normal txs only get 75% of block weight (midnight-node
   * NORMAL_DISPATCH_RATIO), minus on-initialize/inherent weight. On node 2.1.101 a deploy at 60.7% of
   * bytesWritten was included and one at 64.7% rejected with 1010 "Transaction would exhaust the block
   * limits". Don't raise it.
   */
  readonly headroom: number;
};

export const MAINNET_BUDGET: BlockBudget = {
  transactionByteLimit: 1_048_576n,
  block: {
    readTime: 2_000_000_000_000n,
    computeTime: 2_000_000_000_000n,
    blockUsage: 1_000_000n,
    bytesWritten: 50_000n,
    bytesChurned: 50_000_000n
  },
  headroom: 0.6
};

export type BatchDeployOptions<C extends Contract.Any> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly compiledContract: CompiledContract.CompiledContract<C, any>;
  /** Constructor arguments, exactly as you would pass them to deployContract. */
  readonly args?: Contract.InitializeParameters<C>;
  /** For contracts with private state: the constructor's state is stored under `privateStateId` before the deploy is submitted. Required with `initialPrivateState`. */
  readonly privateStateId?: PrivateStateId;
  readonly initialPrivateState?: Contract.PrivateState<C>;
  /** CMA signing key. If omitted a fresh one is sampled (as deployContract does). On a resume with no key stored locally, this key is checked against the contract's authority and stored. */
  readonly signingKey?: SigningKey;
  /** Circuits to put in the initial deploy first (e.g. admin/pause circuits). Others follow in compiled order. */
  readonly priorityCircuits?: readonly string[];
  /** Resume: address of a contract already deployed by a previous run. Skips the deploy step. */
  readonly contractAddress?: ContractAddress;
  readonly budget?: BlockBudget;
  /** false (default) = dry run: build and price the txs, print the plan, submit nothing. */
  readonly execute?: boolean;
  readonly log?: (line: string) => void;
};

export type BatchDeployResult = {
  readonly contractAddress: ContractAddress | undefined;
  /** Circuits carried by the initial deploy (empty when resuming). */
  readonly deployed: readonly string[];
  /** Circuits inserted by this run (or that would be, in a dry run). */
  readonly inserted: readonly string[];
  /** Circuits already on chain when this run started (resume). */
  readonly alreadyOnChain: readonly string[];
  readonly executed: boolean;
};

const overBudget = (tx: UnprovenTransaction, budget: BlockBudget): string[] => {
  const factor = BigInt(Math.round(budget.headroom * 1000));
  const scaled = (v: bigint) => (v * factor) / 1000n;
  const bad: string[] = [];
  const bytes = BigInt(tx.serialize().length);
  if (bytes > scaled(budget.transactionByteLimit)) bad.push(`txBytes ${bytes} > ${scaled(budget.transactionByteLimit)}`);
  const cost = tx.cost(LedgerParameters.initialParameters());
  for (const k of Object.keys(budget.block) as (keyof SyntheticCost)[]) {
    if (cost[k] > scaled(budget.block[k])) bad.push(`${String(k)} ${cost[k]} > ${scaled(budget.block[k])}`);
  }
  return bad;
};

/**
 * Rewrites the (unproven, unbound) deploy tx in place so its ContractDeploy carries only the `keep`
 * operations of `original` (the full constructor state). Everything else — ledger data from the constructor, maintenance authority, balance,
 * Zswap offers — is preserved. Returns the new contract address (the deploy nonce is re-sampled).
 */
export const deployIn = (tx: UnprovenTransaction) => {
  const intents = tx.intents;
  if (!intents || intents.size !== 1) throw new Error('expected exactly one intent in the deploy tx');
  const [[segment, intent]] = [...intents.entries()];
  const idx = intent.actions.findIndex((a: unknown) => a instanceof ContractDeploy);
  if (idx < 0) throw new Error('no ContractDeploy action in the deploy tx');
  return { segment, intent, idx, state: (intent.actions[idx] as ContractDeploy).initialState };
};

export const restrictDeployTo = (
  tx: UnprovenTransaction,
  original: LedgerContractState,
  keep: readonly string[]
): ContractAddress => {
  const { segment, intent, idx } = deployIn(tx);

  const trimmed = new LedgerContractState();
  trimmed.data = original.data;
  trimmed.maintenanceAuthority = original.maintenanceAuthority;
  trimmed.balance = original.balance;
  for (const id of keep) {
    const op = original.operation(id);
    if (!op) throw new Error(`circuit '${id}' missing from constructor state`);
    trimmed.setOperation(id, op);
  }
  const deploy = new ContractDeploy(trimmed);
  const actions = [...intent.actions];
  actions[idx] = deploy;
  intent.actions = actions;
  tx.intents = new Map([[segment, intent]]); // re-computes binding: tx is unproven and unbound
  return deploy.address;
};

export async function batchDeploy<C extends Contract.Any>(
  providers: Ledger9ContractProviders<C>,
  options: BatchDeployOptions<C>
): Promise<BatchDeployResult> {
  const log = options.log ?? ((l: string) => console.log(l));
  const budget = options.budget ?? MAINNET_BUDGET;
  if (!Number.isFinite(budget.headroom) || budget.headroom <= 0 || budget.headroom > 1) {
    throw new Error(`budget.headroom must be a number in (0, 1], got ${budget.headroom}`);
  }
  const execute = options.execute ?? false;
  const mode = execute ? 'EXECUTE' : 'DRY RUN';

  const circuitIds = ContractExecutable.make(options.compiledContract).getProvableCircuitIds() as string[];
  const vkEntries = await providers.zkConfigProvider.getVerifierKeys(circuitIds as Contract.ProvableCircuitId<C>[]);
  const vks = new Map<string, VerifierKey>(vkEntries.map(([id, vk]) => [id as string, vk]));
  const priority = [...new Set(options.priorityCircuits ?? [])];
  for (const id of priority) {
    if (!vks.has(id)) throw new Error(`priorityCircuits: '${id}' is not a provable circuit of this contract`);
  }
  const ordered = [...priority, ...circuitIds.filter((id) => !priority.includes(id))];
  log(`[${mode}] ${ordered.length} provable circuits, ${[...vks.values()].reduce((a, v) => a + v.length, 0)} verifier-key bytes`);

  let contractAddress = options.contractAddress;
  let deployed: string[] = [];

  if (contractAddress === undefined) {
    if (options.initialPrivateState !== undefined && options.privateStateId === undefined) {
      // midnight-js's own deploy refuses this too: the constructor's private state would be lost.
      throw new Error('initialPrivateState needs a privateStateId to store it under');
    }
    const signingKey = options.signingKey ?? sampleSigningKey();
    // midnight-js spreads `args` into the constructor, so leave the key out when there are none.
    const base = { compiledContract: options.compiledContract, signingKey, ...(options.args !== undefined ? { args: options.args } : {}) };
    const deployOptions =
      options.initialPrivateState !== undefined
        ? ({ ...base, initialPrivateState: options.initialPrivateState } as unknown as Ledger9DeployTxOptionsWithPrivateState<C>)
        : (base as unknown as Ledger9DeployTxOptionsBase<C>);
    // Runs the constructor locally and builds the full deploy tx (every verifier key) — not submitted.
    const unsubmitted = await createUnprovenDeployTx(providers, deployOptions as Ledger9DeployTxOptionsWithPrivateState<C>);
    const tx = unsubmitted.private.unprovenTx.deserialize({ v9: Transaction }) as UnprovenTransaction;
    const fullState = deployIn(tx).state;

    // Greedy: add circuits in order while the deploy stays within budget.
    let fit = 0;
    let lastBad: string[] = [];
    while (fit < ordered.length) {
      restrictDeployTo(tx, fullState, ordered.slice(0, fit + 1));
      lastBad = overBudget(tx, budget);
      if (lastBad.length > 0) break;
      fit++;
    }
    if (fit === 0) throw new Error(`even a deploy with one circuit exceeds the budget: ${lastBad.join('; ')}`);
    deployed = ordered.slice(0, fit);
    contractAddress = restrictDeployTo(tx, fullState, deployed);
    log(`[${mode}] batch 1 (deploy): ${deployed.length} circuits: ${deployed.join(', ')}`);
    if (fit < ordered.length) log(`[${mode}]   stopped at '${ordered[fit]}': would exceed ${lastBad.join('; ')}`);

    if (execute) {
      const pds = providers.privateStateProvider;
      // Persist the CMA key and the constructor's private state under the (already known) address
      // BEFORE submitting, so a crash after the deploy lands cannot orphan the contract or lose its
      // private state (a resume can't recreate either). Both are keyed by this contract address
      // (midnight-js 6: setSigningKey and forContract(address)), so they're harmless
      // leftovers if the deploy then fails.
      await pds.setSigningKey(contractAddress, unsubmitted.private.signingKey);
      if (options.privateStateId !== undefined) {
        await pds.forContract(contractAddress).set(options.privateStateId, unsubmitted.private.initialPrivateState);
      }
      log(`[${mode}] contract address: ${contractAddress}  (CMA key stored; re-run with contractAddress to resume)`);
      // submitTx accepts only handles made by its own copy of midnight-js-types: see the NOTES setup.
      const finalized = await submitTx(providers, { unprovenTx: LedgerTransaction.seal('v9', 'Unproven', tx) });
      if (finalized.status !== SucceedEntirely) {
        throw new TxFailedError('deploy', finalized, { contractAddress, signingKey: unsubmitted.private.signingKey });
      }
      log(`[${mode}] batch 1 finalized in block ${finalized.blockHeight} (tx ${finalized.txId})`);
    } else {
      log(`[${mode}] contract address would be ${contractAddress} (re-sampled on a real run)`);
    }
  }

  // Reads the on-chain state as a ledger 9 ContractState (midnight-js 6 returns it serialized).
  const onChainState = async (address: ContractAddress): Promise<LedgerContractState | undefined> => {
    const read = await providers.publicDataProvider.queryContractState(address);
    if (!read) return undefined;
    if (read.contractState.era !== 'v9') {
      throw new Error(`${address} is a ledger 8 contract; this script finishes ledger 9 deploys only. See the runbook.`);
    }
    return read.contractState.deserialize({ v9: LedgerContractState }) as LedgerContractState;
  };

  // Resume / insert phase: diff compiled circuits against what is on chain.
  let alreadyOnChain: string[] = [];
  if (options.contractAddress !== undefined) {
    const state = await onChainState(options.contractAddress);
    if (!state) throw new Error(`no contract state on chain at ${options.contractAddress}`);
    // An operation with no key yet is a slot to fill, not a circuit already deployed.
    const onChain = new Set(state.operations().map(String).filter((id) => state.operation(id)?.verifierKey));
    for (const id of state.operations().map(String)) {
      const local = vks.get(id);
      if (!local) {
        throw new Error(`circuit '${id}' is on chain but not in this build — recompiled? Stop and see the runbook.`);
      }
      const remote = state.operation(id)?.verifierKey;
      if (remote && !verifierKeysEqual(local, remote)) {
        throw new Error(`circuit '${id}' is on chain with a DIFFERENT verifier key — recompiled? Stop and see the runbook.`);
      }
    }
    alreadyOnChain = ordered.filter((id) => onChain.has(id));
    // The inserts are signed with the key stored under the address. Check it (or the one passed in
    // options.signingKey, when nothing is stored) against the contract's authority before any insert.
    // Keys are { tag, value } objects: compare them by both fields.
    const keyId = (k: { tag: unknown; value: string }) => `${String(k.tag)}:${k.value}`;
    const committee = state.maintenanceAuthority.committee.map(keyId);
    const inAuthority = (key: SigningKey) => committee.includes(keyId(signatureVerifyingKey({ tag: key.tag, value: key.value } as SigningKey)));
    const stored = await providers.privateStateProvider.getSigningKey(options.contractAddress);
    if (stored) {
      if (options.signingKey !== undefined && keyId(options.signingKey) !== keyId(stored)) {
        throw new Error(`options.signingKey differs from the CMA key stored for ${options.contractAddress}; pass the stored one, or none`);
      }
      if (!inAuthority(stored)) throw new Error(`the CMA key stored for ${options.contractAddress} is not in its maintenance authority — cannot insert keys`);
    } else if (options.signingKey !== undefined) {
      if (!inAuthority(options.signingKey)) throw new Error(`options.signingKey is not in the maintenance authority of ${options.contractAddress} — cannot insert keys`);
      if (execute) await providers.privateStateProvider.setSigningKey(options.contractAddress, options.signingKey);
      log(`[${mode}] no CMA key was stored for ${options.contractAddress}: ${execute ? 'stored' : 'would store'} options.signingKey, which matches its authority`);
    } else {
      throw new Error(`no CMA signing key stored locally for ${options.contractAddress} — pass it as signingKey, or cannot insert keys`);
    }
    log(`[${mode}] resuming ${options.contractAddress}: ${alreadyOnChain.length}/${ordered.length} circuits already on chain`);
  }
  const done = new Set([...deployed, ...alreadyOnChain]);
  const toInsert = ordered.filter((id) => !done.has(id));
  log(`[${mode}] batches 2..${toInsert.length + 1}: ${toInsert.length} verifier-key insert txs (one circuit each, sequential)`);

  const inserted: string[] = [];
  if (execute) {
    for (const id of toInsert) {
      // Re-check on chain before each insert so an interrupted run can simply be re-run.
      const state = await onChainState(contractAddress);
      if (state?.operation(id)?.verifierKey) {
        log(`  = ${id} already on chain, skipping`);
        continue;
      }
      const res = await submitInsertVerifierKeyTx(
        providers,
        options.compiledContract,
        contractAddress,
        id as Contract.ProvableCircuitId<C>,
        vks.get(id)!
      );
      inserted.push(id);
      log(`  + ${id} inserted (block ${res.public.blockHeight}) [${inserted.length}/${toInsert.length}]`);
    }
    log(`[${mode}] done. All ${ordered.length} circuits have verifier keys; findDeployedContract() will now succeed.`);
  } else {
    for (const id of toInsert) log(`  would insert ${id}`);
    inserted.push(...toInsert);
  }

  return { contractAddress, deployed, inserted, alreadyOnChain, executed: execute };
}
