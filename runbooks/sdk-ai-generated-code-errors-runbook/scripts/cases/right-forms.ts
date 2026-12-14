// The form check-sdk.mjs recommends for each mistake, typechecked (tsc --strict) against the network set
// (Midnight.js 6.0.0 under @midnightntwrk, wallet SDK 2.0.1, compact-runtime 0.22.0, dapp-connector-api 4.1.0),
// with cases/contract/counter.compact compiled by Compact 0.37.0 into ./contract/out.
import {
  createLedger9MidnightProvider,
  createLedger9WalletProvider,
  type ContractStateRead,
  type Ledger9WalletProvider,
  type MidnightProvider,
  type MidnightProviders,
  type ProofProvider,
  type PublicDataProvider,
  type WalletProvider,
  type ZKConfigProvider,
} from '@midnightntwrk/midnight-js-types';
import type { FinalizedTransaction, UnprovenTransaction, TransactionId } from '@midnightntwrk/midnight-js-protocol/v9';
import { sampleCoinPublicKey } from '@midnightntwrk/midnight-js-protocol/v9';
import {
  type ContractAddress,
  ContractState,
  createConstructorContext,
  createCircuitContext,
  sampleContractAddress,
} from '@midnight-ntwrk/compact-runtime';
import type { Contract } from '@midnightntwrk/compact-js';
import {
  createKeystore,
  InMemoryTransactionHistoryStorage,
  mergeWalletEntries,
  WalletEntrySchema,
  WalletFacade,
  type FacadeState,
  type ShieldedWallet,
  type DustWallet,
} from '@midnightntwrk/wallet-sdk';
import { levelPrivateStateProvider } from '@midnightntwrk/midnight-js-level-private-state-provider';
import type { InitialAPI, ConnectedAPI } from '@midnightntwrk/dapp-connector-api';
import * as Counter from './contract/out/contract/index.js';

// Moved names: imported from where they live now (ledger 9 types from /v9).
export type Moved = [MidnightProviders, FinalizedTransaction, UnprovenTransaction, ContractAddress];

// ImpureCircuitId → Contract.ProvableCircuitId
export type CounterCircuit = Contract.ProvableCircuitId<Counter.Contract<undefined>>;

// WalletFacade: static init with wallet factories; history storage takes a schema.
export const history = new InMemoryTransactionHistoryStorage(WalletEntrySchema, mergeWalletEntries);
export const makeWallet = (init: Parameters<typeof WalletFacade.init>[0]): Promise<WalletFacade> => WalletFacade.init(init);

// Wallet SDK 2: the keystore takes the key with its signature scheme; balancing takes no keys.
export const keystore = (secret: Uint8Array, networkId: string) => createKeystore({ kind: 'schnorr', secret }, networkId);
export const balance = (facade: WalletFacade, tx: Parameters<WalletFacade['balanceUnboundTransaction']>[0], ttl: Date) =>
  facade.balanceUnboundTransaction(tx, { ttl });
export const sign = (facade: WalletFacade, recipe: Parameters<WalletFacade['signRecipe']>[0], ks: ReturnType<typeof createKeystore>) =>
  facade.signRecipe(recipe, (payload) => ks.signDataAsync(payload));

// Wallet SDK 2: the sub-wallets start from a seed (or keys by epoch), not startWithSecretKey(s).
export const startShielded = (w: ReturnType<typeof ShieldedWallet>, seed: Uint8Array) => w.startWithSeed(seed);
export const startDust = (w: ReturnType<typeof DustWallet>, seed: Uint8Array) => w.startWithSeed(seed);

// DUST balance: a method on the DUST wallet state, at a point in time.
export const dustNow = (state: FacadeState): bigint => state.dust.balance(new Date());
export const synced = (state: FacadeState): boolean => state.isSynced;

// levelPrivateStateProvider: the two required fields, no walletProvider.
export const privateState = levelPrivateStateProvider({
  privateStateStoreName: 'counter-private-state',
  privateStoragePasswordProvider: async () => 'a password from your secret store',
  accountId: 'the wallet address',
});

// Wallet and midnight providers: a ledger 9 implementation lifted by the midnight-js-types helpers
// (synchronous key getters; read the keys first).
export const walletProvider = (impl: Ledger9WalletProvider): WalletProvider => createLedger9WalletProvider(impl);
export const midnightProvider = (submit: (tx: Parameters<Parameters<typeof createLedger9MidnightProvider>[0]>[0]) => Promise<TransactionId>): MidnightProvider =>
  createLedger9MidnightProvider(submit);

// The provider set carries the network ID (setNetworkId is gone) and the transaction TTL.
export const providers = (
  parts: Omit<MidnightProviders<CounterCircuit>, 'config' | 'zkConfigProvider'> & { zkConfigProvider: ZKConfigProvider<CounterCircuit> },
): MidnightProviders<CounterCircuit> => ({ ...parts, config: { networkId: 'preprod', ttlSeconds: 3600 } });

// ProofProvider: not generic.
export type Proofs = ProofProvider;

// Reading the ledger: the read holds serialized state; decode it with compact-runtime's ContractState.
export const readRound = async (pdp: PublicDataProvider, address: ContractAddress): Promise<bigint> => {
  const read: ContractStateRead | null = await pdp.queryContractState(address);
  if (read === null) throw new Error('no contract at that address');
  return Counter.ledger(read.contractState.deserialize({ v9: ContractState }).data).round;
};

// DApp connector 4.x: InitialAPI at window.midnight[walletId], connect() returns ConnectedAPI.
export const connect = async (walletId: string): Promise<ConnectedAPI> => {
  const initial: InitialAPI | undefined = window.midnight?.[walletId];
  if (!initial) throw new Error(`no wallet ${walletId}`);
  return initial.connect('preprod');
};

// Contract test without a network: the constructor and circuits are async, createCircuitContext takes one
// options object, and the results sit under context.callContext.
export const roundAfterIncrement = async (): Promise<bigint> => {
  const contract = new Counter.Contract({});
  const coinPublicKey = sampleCoinPublicKey();
  const { currentContractState, currentPrivateState } = await contract.initialState(createConstructorContext({}, coinPublicKey));
  const ctx = createCircuitContext({
    circuitId: 'increment',
    contractAddress: sampleContractAddress(),
    coinPublicKeyOrZswapState: coinPublicKey,
    contractState: currentContractState.data,
    privateState: currentPrivateState,
  });
  const next = await contract.circuits.increment(ctx);
  return Counter.ledger(next.context.callContext.currentQueryContext.state).round;
};
