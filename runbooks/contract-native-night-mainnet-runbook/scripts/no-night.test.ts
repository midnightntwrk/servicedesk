// no-night.test.ts: what token-transfers' NIGHT circuits do for a wallet that has DUST but no NIGHT,
// the position of a Mainnet wallet funded through cNIGHT. It's the experiment behind the
// contract-native-night-mainnet runbook (results in check-night-usage.NOTES.md).
//
// Where it goes: midnight-examples at commit 8603247, the one it was run on (2026-12-02), in
// examples/token-transfers/src/test/no-night.test.ts (its imports are relative to that folder).
// It runs on the example's local network only, never on a public one:
//
//   git checkout 8603247
//   npm ci
//   cd examples/token-transfers
//   compact compile +0.36.1 contract/token-transfers.compact contract/managed/token-transfers
//   npm run env:up
//   NODE_OPTIONS='--experimental-vm-modules' MIDNIGHT_NETWORK=local npx vitest run src/test/no-night.test.ts
//
// Alice (a genesis seed) has NIGHT and deploys. Nora (a fresh seed, not a genesis wallet) gets
// DUST without NIGHT: a sponsor wallet receives NIGHT from Alice and registers it for DUST
// generation with Nora's DUST address as the receiver. Every outcome, with each error's whole
// cause chain, is written to NO_NIGHT_RESULTS (a JSON file, default no-night-results.json).
//
// It signs and submits only on that local network, with throwaway local seeds.

import { describe, it, beforeAll, afterAll } from 'vitest';
import { WebSocket } from 'ws';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import * as Rx from 'rxjs';
import { firstValueFrom } from 'rxjs';
import pino from 'pino';
import { deployContract, submitCallTx, type DeployedContract } from '@midnight-ntwrk/midnight-js-contracts';
import { type ContractAddress, encodeUserAddress } from '@midnight-ntwrk/midnight-js-protocol/v9/compact-runtime';
import { nativeToken } from '@midnight-ntwrk/midnight-js-protocol/v9';
import { type EnvironmentConfiguration } from '@midnight-ntwrk/testkit-js';
import { assembleWallet, registerNightForDust, transferNight, type AssembledWallet } from '@midnightntwrk/mnkit-wallet';

import { getConfig } from '../config.js';
import { MidnightWalletProvider, syncWallet, LOCAL_SEEDS } from '../wallet.js';
import { buildProviders, type TokenTransfersProviders } from '../providers.js';
import { CompiledTokenTransfersContract, type Contract, zkConfigPath } from '../../contract/index.js';

// @ts-expect-error WebSocket global assignment for apollo
globalThis.WebSocket = WebSocket;

const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info', transport: { target: 'pino-pretty' } });
const STAR = 1_000_000n;
const NIGHT = nativeToken().raw;
const STATE_ID = 'NoNightState';
const NORA_SEED = createHash('sha256').update('no-night experiment: nora').digest('hex');
const SPONSOR_SEED = createHash('sha256').update('no-night experiment: sponsor').digest('hex');
const results: Record<string, unknown> = { startedAt: new Date().toISOString() };
const out = process.env['NO_NIGHT_RESULTS'] ?? 'no-night-results.json';
const big = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
const save = () => writeFileSync(out, JSON.stringify(results, big, 2));

// Every level of the cause chain: class, name, message, and the wallet's tagged fields.
function describeError(e: unknown) {
  const chain: Record<string, unknown>[] = [];
  let cur: unknown = e;
  for (let depth = 0; cur !== undefined && cur !== null && depth < 8; depth++) {
    const c = cur as Record<string, unknown> & { constructor?: { name?: string }; cause?: unknown };
    let json: string | undefined;
    try {
      json = JSON.stringify(c, big);
    } catch {
      json = undefined;
    }
    chain.push({
      class: c?.constructor?.name,
      name: c?.['name'],
      _tag: c?.['_tag'],
      message: c?.['message'],
      string: String(cur),
      json: json && json.length < 2000 ? json : json?.slice(0, 2000),
    });
    cur = c?.cause;
  }
  return chain;
}

describe('NIGHT circuits with DUST but no NIGHT (ledger 9)', () => {
  const config = getConfig();
  let alice: MidnightWalletProvider;
  let nora: MidnightWalletProvider;
  let aliceP: TokenTransfersProviders;
  let noraP: TokenTransfersProviders;
  let contractAddress: ContractAddress;

  const env: EnvironmentConfiguration = {
    walletNetworkId: config.networkId,
    networkId: config.networkId,
    indexer: config.indexer,
    indexerWS: config.indexerWS,
    node: config.node,
    nodeWS: config.nodeWS,
    faucet: config.faucet,
    proofServer: config.proofServer,
  };

  async function balances(w: MidnightWalletProvider) {
    const s = await firstValueFrom(w.wallet.state());
    const night = BigInt(((s.unshielded.balances ?? {}) as Record<string, bigint>)[NIGHT] ?? 0n);
    const dust = BigInt(s.dust.balance(new Date()) as unknown as bigint);
    return { night, dust };
  }

  async function attempt(label: string, who: MidnightWalletProvider, p: TokenTransfersProviders, circuitId: string, args: unknown[]) {
    const before = await balances(who);
    const t0 = Date.now();
    let outcome: Record<string, unknown>;
    try {
      const res = await (submitCallTx as any)(p, {
        compiledContract: CompiledTokenTransfersContract,
        contractAddress,
        privateStateId: STATE_ID,
        circuitId,
        args,
      });
      outcome = { ok: true, status: res.public?.status, txId: res.public?.txId, blockHeight: res.public?.blockHeight };
    } catch (e) {
      outcome = { ok: false, error: describeError(e) };
    }
    const ms = Date.now() - t0;
    await new Promise((r) => setTimeout(r, 8000)); // let the wallet see the result
    const after = await balances(who);
    results[label] = { circuitId, args, ms, before, after, ...outcome };
    logger.info(`${label}: ${JSON.stringify(results[label], big)}`);
    save();
  }

  beforeAll(async () => {
    if (config.networkId !== 'undeployed') throw new Error('no-night.test.ts runs only on the local network (MIDNIGHT_NETWORK=local)');

    // 1. Give Nora DUST without NIGHT, the way `npm run fund:wallet` does.
    const strictlyComplete = (p: unknown) =>
      typeof (p as any)?.isStrictlyComplete === 'function' && (p as any).isStrictlyComplete();
    const opened: AssembledWallet[] = [];
    const open = async (seed: string) => {
      const w = await assembleWallet(logger, env, { kind: 'seed', value: seed });
      opened.push(w);
      await w.facade.start(w.seeds);
      await firstValueFrom(
        w.facade.state().pipe(
          Rx.filter((s: any) => strictlyComplete(s.shielded.progress) && strictlyComplete(s.unshielded.progress) && strictlyComplete(s.dust.progress)),
          Rx.take(1),
        ),
      );
      return w;
    };
    const genesis = await open(LOCAL_SEEDS.ALICE);
    const sponsor = await open(SPONSOR_SEED);
    const noraW = await open(NORA_SEED);
    const noraDust = await noraW.facade.dust.getAddress();
    const sponsorAddr = await sponsor.facade.unshielded.getAddress();
    results.fundNightToSponsor = await transferNight(genesis, sponsorAddr, 100_000n * STAR);
    await firstValueFrom(
      sponsor.facade.state().pipe(Rx.filter((s: any) => s.unshielded.availableCoins.some((c: any) => c.utxo.type === NIGHT)), Rx.take(1)),
    );
    results.registerSponsorNightForNora = await registerNightForDust(sponsor, noraDust);
    for (const w of opened) await w.facade.stop().catch(() => undefined);
    save();

    // 2. The two wallets the calls use.
    alice = await MidnightWalletProvider.build(logger, env, { kind: 'seed', value: LOCAL_SEEDS.ALICE });
    nora = await MidnightWalletProvider.build(logger, env, { kind: 'seed', value: NORA_SEED });
    await alice.start();
    await nora.start();
    await syncWallet(logger, alice.wallet, 10 * 60_000);
    await syncWallet(logger, nora.wallet, 10 * 60_000);

    // Wait until Nora has enough DUST to pay fees with.
    const t0 = Date.now();
    while ((await balances(nora)).dust === 0n && Date.now() - t0 < 15 * 60_000) await new Promise((r) => setTimeout(r, 5000));
    if ((await balances(nora)).dust === 0n) throw new Error('Nora has no DUST after 15 minutes: the sponsor registration failed or DUST is not generating');
    await new Promise((r) => setTimeout(r, 60_000)); // a minute more of generation, for the fees
    results.noraAtStart = await balances(nora);
    // Nora's seed is fixed and the last control pays her NIGHT, so a network that wasn't reset
    // (npm run env:down) would make this measure a wallet that has NIGHT.
    if ((results.noraAtStart as { night: bigint }).night !== 0n) throw new Error('Nora already holds NIGHT: reset the local network (npm run env:down && npm run env:up) and run again');
    results.aliceAtStart = await balances(alice);
    save();

    aliceP = buildProviders(alice, zkConfigPath, config);
    noraP = buildProviders(nora, zkConfigPath, config);
  }, 40 * 60_000);

  afterAll(async () => {
    results.finishedAt = new Date().toISOString();
    save();
    await alice?.stop().catch(() => undefined);
    await nora?.stop().catch(() => undefined);
  });

  it('deploys token-transfers as Alice', async () => {
    const deployed: DeployedContract<Contract> = await deployContract(aliceP, {
      compiledContract: CompiledTokenTransfersContract,
      privateStateId: STATE_ID,
      initialPrivateState: {},
    });
    contractAddress = deployed.deployTxData.public.contractAddress;
    results.contractAddress = contractAddress;
    save();
    // Nora calls a contract Alice deployed: give Nora's private-state store the (empty) state.
    // midnight-js 5 scopes private state per contract.
    await (noraP.privateStateProvider as any).forContract(contractAddress).set(STATE_ID, {});
  }, 10 * 60_000);

  const userAddr = (w: MidnightWalletProvider) => ({ bytes: encodeUserAddress(w.unshieldedKeystore.getAddress()) });

  it('Nora (DUST, no NIGHT) calls receiveNightTokens', async () => {
    await attempt('noraReceiveNight', nora, noraP, 'receiveNightTokens', [5_000n]);
  }, 10 * 60_000);

  it('Nora calls sendNightTokensToUser on a contract that holds no NIGHT', async () => {
    await attempt('noraSendNightFromEmptyContract', nora, noraP, 'sendNightTokensToUser', [2_000n, userAddr(nora)]);
  }, 10 * 60_000);

  it('Alice (has NIGHT) calls sendNightTokensToUser on a contract that holds no NIGHT', async () => {
    await attempt('aliceSendNightFromEmptyContract', alice, aliceP, 'sendNightTokensToUser', [2_000n, userAddr(alice)]);
  }, 10 * 60_000);

  it('control: Alice calls receiveNightTokens', async () => {
    await attempt('aliceReceiveNight', alice, aliceP, 'receiveNightTokens', [5_000n]);
  }, 10 * 60_000);

  it('control: Nora calls sendNightTokensToUser once the contract holds NIGHT', async () => {
    await attempt('noraSendNightFromFundedContract', nora, noraP, 'sendNightTokensToUser', [2_000n, userAddr(nora)]);
  }, 10 * 60_000);
});
