#!/usr/bin/env node
/**
 * check-sdk.mjs: read-only check of a DApp's Midnight SDK usage. Does every Midnight package it
 * depends on exist, under that name and at that version, in the generation the networks run? Does every
 * name it imports from them exist there? It catches what AI-written TypeScript gets wrong before
 * `npm install` or `tsc` does, and says what to use instead.
 *
 * It reads package.json, tsconfig*.json, .npmrc and .yarnrc(.yml) files and .ts/.tsx/.js/.jsx/.mjs/.cjs
 * sources under the paths given (not node_modules, dist or build) and compares them with sdk-index.json,
 * which lists every export of the network set (Midnight.js 6.0.0 and testkit-js 6.0.0, published only
 * under `@midnightntwrk`; wallet SDK 2.0.1; dapp-connector-api 4.1.0; compact-runtime 0.22.0, still
 * `@midnight-ntwrk`) and of three older generations AI tools learned (midnight-js 5.0.1, 4.1.1 and 3.0.0
 * with their wallet SDK, runtime and connector), plus every published version of each package.
 * Nothing is installed, compiled, signed, written or sent.
 *
 * Requirements: Node >= 20. No npm install. sdk-index.json next to this script.
 *
 * Usage:
 *   node check-sdk.mjs [file or directory …]        (default: the current directory)
 *   node check-sdk.mjs --explain "<npm, tsc or Node error text>"
 *   node check-sdk.mjs --index <path to sdk-index.json> …
 *
 * Exit code: 0 = nothing found (or the error was explained), 2 = findings (or the error isn't one this
 * script knows), 1 = could not run.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'usage: node check-sdk.mjs [paths…] | --explain "<error text>" [--index <sdk-index.json>]';
const SCOPES = ['@midnight-ntwrk/', '@midnightntwrk/'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', 'coverage', '.turbo', '.cache']);
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TOOLCHAIN = 'the toolchain runbook (runbooks/toolchain-version-mismatch-runbook)';

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

// ---------- arguments ----------
const argv = process.argv.slice(2);
let explainText;
let indexPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sdk-index.json');
const targets = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--help' || a === '-h') {
    console.log(USAGE);
    process.exit(0);
  } else if (a === '--explain') {
    explainText = argv[++i];
    if (explainText === undefined) fail(`--explain needs the error text\n${USAGE}`);
  } else if (a === '--index') {
    indexPath = argv[++i];
    if (!indexPath) fail(`--index needs a path\n${USAGE}`);
  } else if (a.startsWith('--')) fail(`unknown option ${a}\n${USAGE}`);
  else targets.push(a);
}

let IDX;
try {
  IDX = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
} catch (e) {
  fail(`can't read ${indexPath}: ${e.message}`);
}
const CUR = IDX.current.modules; // specifier → [names]
// Older generations, newest first: [{ name, versions, modules }]. (An index from before 2026-12 had one, as an object.)
const GENS = Array.isArray(IDX.legacy) ? IDX.legacy : [{ name: 'the older generation', ...IDX.legacy }];
const PKGS = IDX.packages; // name → { latest, versions }
const CURV = IDX.current.versions; // package → version in the network set

// ---------- knowledge that the index can't infer (each one reproduced, see the NOTES) ----------
const pkgOf = (spec) => spec.split('/').slice(0, 2).join('/');
const shortOf = (name) => name.split('/')[1];
const twin = (name) => (name.startsWith('@midnight-ntwrk/') ? name.replace('@midnight-ntwrk/', '@midnightntwrk/') : name.replace('@midnightntwrk/', '@midnight-ntwrk/'));
// The network set's version of a package, whichever scope it is installed under.
const cv = (short) => CURV[`@midnightntwrk/${short}`] ?? CURV[`@midnight-ntwrk/${short}`];
const MJS = cv('midnight-js-contracts');
const WSDK = cv('wallet-sdk');
const CRT = cv('compact-runtime');
const DCA = cv('dapp-connector-api');
const TESTKIT = cv('testkit-js');
const COMPILER = '0.37.0'; // the support matrix's Compact toolchain; its output calls checkRuntimeVersion('0.22.0')
// compact-runtime version a compiled contract checks for → the compiler that wrote it (each pair compiled and read).
const COMPILER_FOR_RUNTIME = { '0.22.0': '0.37.0', '0.20.0': '0.35.0', '0.16.0': '0.31.1', '0.14.0': '0.28.0 or 0.29.0' };
const CONFIG_FORM = "`config: { networkId: '<network>', ttlSeconds: 3600 }` on the provider set (`MidnightProviders.config`)";

// The scope move: Midnight.js 6.0.0, testkit-js 6.0.0, compact-js 6.x and platform-js 4.x are published only under
// @midnightntwrk. A @midnight-ntwrk name whose twin is in the network set: `same` when the old name also has that release
// (the wallet SDK and the DApp connector are published under both), else the old name stops below it.
function scopeMove(name) {
  if (!name.startsWith('@midnight-ntwrk/') || CURV[name]) return null;
  const to = twin(name);
  const want = CURV[to];
  if (!want) return null;
  const last = (PKGS[name]?.versions ?? []).filter((v) => !v.includes('-')).sort(vcmp).at(-1);
  return { to, want, last, same: !!PKGS[name]?.versions.includes(want) };
}
function scopeMsg(name, sm, pinned) {
  if (sm.same) return `\`${name}\` is the old name: the network set installs \`${sm.to}\` ${sm.want} (the support matrix lists the wallet SDK and the DApp connector under \`@midnightntwrk\`), so in a project installed that way this import doesn't resolve (TS2307, Node ERR_MODULE_NOT_FOUND), and installing both names gives two copies. Use \`${sm.to}\`.`;
  const what = /^midnight-js/.test(shortOf(name)) ? `Midnight.js ${sm.want}` : `${shortOf(name)} ${sm.want}`;
  const etarget = pinned && !PKGS[name]?.versions.includes(pinned) ? ` (\`${name}@${pinned}\` fails: npm ETARGET, No matching version found)` : '';
  return `\`${name}\` stops at ${sm.last ?? 'no release'}${etarget}; ${what} is published only as \`${sm.to}\`. Use "${sm.to}": "${sm.want}" and import from '${sm.to}'.`;
}

// Old-generation packages: they install, but the networks' stack doesn't use them.
const LEDGER9 = '`@midnightntwrk/midnight-js-protocol/v9` (or `@midnightntwrk/ledger-v9`)';
const LEGACY_PACKAGES = {
  wallet: `the pre-SDK wallet API (\`WalletBuilder\`). The networks use the wallet SDK: \`@midnightntwrk/wallet-sdk\` ${WSDK}, with \`WalletFacade.init(…)\``,
  'wallet-api': `the interface of that old wallet. Use the wallet SDK (\`@midnightntwrk/wallet-sdk\` ${WSDK})`,
  ledger: `ledger 4 (2025). The networks run ledger 9: ${LEDGER9}`,
  'ledger-v6': `ledger 6. The networks run ledger 9: ${LEDGER9}`,
  'ledger-v7': `ledger 7. The networks run ledger 9: ${LEDGER9}`,
  'ledger-v8': `ledger 8 (midnight-js 4.x). The networks run ledger 9 (support matrix): ${LEDGER9}`,
  zswap: `the old standalone zswap package. Its types are in the ledger package now: ${LEDGER9}`,
  'onchain-runtime': `an on-chain runtime several generations old. compact-runtime ${CRT} brings \`@midnightntwrk/onchain-runtime-v4\`; don't install it yourself`,
  'onchain-runtime-v1': `an old on-chain runtime. compact-runtime ${CRT} brings \`@midnightntwrk/onchain-runtime-v4\``,
  'onchain-runtime-v2': `an old on-chain runtime. compact-runtime ${CRT} brings \`@midnightntwrk/onchain-runtime-v4\``,
  'onchain-runtime-v3': `the ledger 8 on-chain runtime (compact-runtime 0.16.0). compact-runtime ${CRT} brings \`@midnightntwrk/onchain-runtime-v4\``,
  'midnight-js-network-id': `the network-ID package, last published at 4.1.1: midnight-js 5.0 dropped it, and Midnight.js ${MJS} has no \`setNetworkId\`. Remove it and pass the network as ${CONFIG_FORM}`,
  'midnight-js-testing': `an old test package (2.x). The network set uses \`@midnightntwrk/testkit-js\` ${TESTKIT}`,
};
// Names that aren't on npm at all.
const NOT_ON_NPM = {
  'compact-compiler': `The Compact compiler isn't an npm package. Install the \`compact\` CLI and build with \`compact compile +${COMPILER} …\`.`,
  compactc: `The Compact compiler isn't an npm package. Install the \`compact\` CLI and build with \`compact compile +${COMPILER} …\`.`,
  compact: `The Compact compiler isn't an npm package. Install the \`compact\` CLI and build with \`compact compile +${COMPILER} …\`.`,
  zkir: 'The ZKIR packages are `@midnightntwrk/zkir-v2` and `@midnightntwrk/zkir-v3`, and Midnight.js already depends on the one it needs.',
  'midnight-js-network-id': `midnight-js 5.0 dropped the network-ID package (\`@midnight-ntwrk/midnight-js-network-id\` stops at 4.1.1), so there is no \`@midnightntwrk\` one. Remove it: Midnight.js ${MJS} takes ${CONFIG_FORM}.`,
};
// Packages outside the Midnight scopes that AI tools name wrongly.
const THIRD_PARTY = {
  '@openzeppelin-compact/contracts-simulator': `isn't on npm (404). The package is \`@openzeppelin/compact-simulator\`; its latest, 0.6.0, depends on compact-runtime ^0.21.0 and \`@midnight-ntwrk/midnight-js-*\` ^5.0.0, so no release is built on the network set (compact-runtime ${CRT}, Midnight.js ${MJS}) yet`,
};

// Names that changed between the generations AI tools learned and the network set.
const RENAMES = {
  ImpureCircuitId: `compact-js 2.4.0 called it \`ImpureCircuitId\`; from 2.5 it is \`ProvableCircuitId\` (use it as \`Contract.ProvableCircuitId<C>\` from \`@midnightntwrk/compact-js\` ${cv('compact-js')}, or \`@midnightntwrk/midnight-js-protocol/v9/compact-js\`)`,
  constructorContext: `compact-runtime 0.9.0 had \`constructorContext\`; ${CRT} has \`createConstructorContext\``,
  DAppConnectorAPI: `that is dapp-connector-api 1.x–3.0 (the object at \`window.midnight.<key>\`, with \`enable()\`). ${DCA} has \`InitialAPI\` (the object at \`window.midnight.<wallet id>\`); its \`connect(networkId)\` returns a \`ConnectedAPI\``,
  DAppConnectorWalletAPI: `that is dapp-connector-api 1.x–3.0 (what \`enable()\` returned). In ${DCA} the connected wallet is a \`ConnectedAPI\`, returned by \`InitialAPI.connect(networkId)\``,
  UnprovenTransaction: `midnight-js-types 2.x and earlier re-exported the ledger's \`UnprovenTransaction\`; later ones don't. The ledger 9 type is in \`@midnightntwrk/midnight-js-protocol/v9\``,
  UnboundTransaction: `midnight-js-types 3.x and 4.x exported \`UnboundTransaction\`; 5.0.1 and ${MJS} don't. A wallet provider now gets a \`LedgerTransaction<'Unbound', 'v9'>\` handle (\`LedgerTransaction\` from \`@midnightntwrk/midnight-js-types\`): implement \`Ledger9WalletProvider\` and wrap it with \`createLedger9WalletProvider\``,
  setNetworkId: `midnight-js 5.0 removed \`setNetworkId\` with the \`midnight-js-network-id\` package (last published 4.1.1). Midnight.js ${MJS} takes ${CONFIG_FORM}; the wallet SDK takes the network ID in its own configuration`,
  getNetworkId: `midnight-js 5.0 removed \`getNetworkId\` with the \`midnight-js-network-id\` package. Keep the network ID in your own config and pass it as ${CONFIG_FORM}`,
};

// Source patterns that compile against an older generation but not the network set. Per line.
const SHAPE_RULES = [
  {
    id: 'new-wallet-facade',
    re: /\bnew\s+WalletFacade\s*\(/,
    msg: '`WalletFacade`\'s constructor is private (TS2673). Create it with `await WalletFacade.init({ configuration, shielded: () => shieldedWallet, unshielded: () => unshieldedWallet, dust: () => dustWallet })`: the three wallets are passed as functions.',
  },
  {
    id: 'history-storage-no-args',
    re: /new\s+InMemoryTransactionHistoryStorage\s*\(\s*\)/,
    msg: `\`InMemoryTransactionHistoryStorage\` takes a schema (TS2554 without one): \`new InMemoryTransactionHistoryStorage(WalletEntrySchema, mergeWalletEntries)\`, all three from \`@midnightntwrk/wallet-sdk\`.`,
  },
  {
    id: 'dust-wallet-balance',
    re: /\.walletBalance\b/,
    msg: 'The DUST wallet state has no `walletBalance`. Use `state.dust.balance(new Date())`, from `wallet.state()` or `await wallet.waitForSyncedState()`.',
  },
  {
    id: 'contract-index-cjs',
    re: /contract\/(?:out\/contract\/)?index\.cjs['"]/,
    msg: `Compact 0.28 and later (${COMPILER} too) write the compiled contract as \`contract/index.js\` (an ES module), not \`index.cjs\`. Import \`…/contract/index.js\`.`,
  },
  {
    id: 'generic-proof-provider',
    re: /\bProofProvider\s*</,
    msg: `\`ProofProvider\` isn't generic in midnight-js 4.x to ${MJS} (TS2315). Drop the type argument.`,
  },
  {
    id: 'async-key-getter',
    re: /\b(?:getCoinPublicKey|getEncryptionPublicKey)\s*(?::\s*async\b|\(\s*\)\s*:\s*Promise\b)|\basync\s+(?:getCoinPublicKey|getEncryptionPublicKey)\s*\(/,
    msg: `\`WalletProvider.getCoinPublicKey()\` and \`getEncryptionPublicKey()\` are synchronous in midnight-js (3.x to ${MJS}); an async one fails with TS2322. Read the keys first (for example \`await connectedApi.getShieldedAddresses()\`), then return them from plain functions.`,
  },
  {
    id: 'charged-state-data',
    re: /currentQueryContext\.state\.data\b/,
    msg: '`currentQueryContext.state` is a `ChargedState`, which has no `data` (only `state`). Pass it straight to the contract\'s `ledger()`, which accepts a `ChargedState`: `ledger(result.context.callContext.currentQueryContext.state)`.',
  },
  {
    id: 'wallet-builder',
    re: /\bWalletBuilder\s*\.\s*(?:build|buildFromSeed|restore)\b/,
    msg: `\`WalletBuilder.build…\` is the old \`@midnight-ntwrk/wallet\` API. Use the wallet SDK (\`@midnightntwrk/wallet-sdk\` ${WSDK}): \`HDWallet\` for keys, then \`WalletFacade.init(…)\`.`,
  },
  {
    id: 'create-keystore-raw-key',
    re: /\bcreateKeystore\s*\(\s*(?![{\s]|$)/,
    msg: `wallet SDK 2 \`createKeystore\` takes the key with its signature scheme, not the raw bytes (TS2345 \`… is not assignable to parameter of type 'UnshieldedSecretKey'\`): \`createKeystore({ kind: 'schnorr', secret }, networkId)\`.`,
  },
  {
    id: 'start-with-secret-keys',
    re: /\.startWithSecretKeys?\s*\(/,
    msg: 'Wallet SDK 2 has no `startWithSecretKeys` / `startWithSecretKey` on `ShieldedWallet(config)` or `DustWallet(config)` (TS2551). Start them with `await ShieldedWallet(config).startWithSeed(seed)` and `await DustWallet(config).startWithSeed(seed, dustParameters)` (or `startWithKeys(keysByEpoch)`); both return promises.',
  },
  {
    id: 'circuit-context-fields',
    re: /(?<!callContext\s*\??)\.\s*currentQueryContext\b|\b(?!callContext\b)(?:\w*[cC]ontext\w*|ctx\w*)\s*\??\.\s*(?:currentPrivateState|currentZswapLocalState)\b/,
    msg: `Since compact-runtime 0.20 (${CRT} in the network set) a \`CircuitContext\` keeps the call's state under \`callContext\` (TS2339 \`Property 'currentQueryContext' does not exist on type 'CircuitContext'\`): \`result.context.callContext.currentQueryContext.state\`, \`….callContext.currentPrivateState\`, \`….callContext.currentZswapLocalState\`.`,
  },
];

// `<contract>.circuits.<name>(` (array methods excluded: code generators keep circuit lists named `circuits`).
const CIRCUIT_CALL = '(?:circuits|impureCircuits|provableCircuits)\\s*\\.\\s*(?!(?:map|find|filter|forEach|some|every|reduce|flatMap|includes|slice|sort|concat|join|indexOf|findIndex|at|keys|values|entries|length)\\b)[\\w$]+';
// Patterns over the whole source (they can span lines). Each reports the line where the match starts.
const SOURCE_RULES = [
  {
    id: 'initial-state-sync',
    re: /=\s*(?!await\b)(?:[\w$]+\s*\.\s*)+initialState\s*\(/g,
    msg: `\`Contract.initialState(…)\` returns a promise in contracts from Compact 0.35 and later (${COMPILER} too, with compact-runtime ${CRT}): \`await contract.initialState(createConstructorContext(privateState, coinPublicKey))\` (TS2339 \`… does not exist on type 'Promise<ConstructorResult<…>>'\` without it).`,
  },
  {
    id: 'circuit-call-sync',
    re: new RegExp(
      `=\\s*(?!await\\b)(?:[\\w$]+\\s*\\.\\s*)+${CIRCUIT_CALL}\\s*\\(|\\.\\s*${CIRCUIT_CALL}\\s*\\([^()]*\\)\\s*\\.\\s*(?:context|result)\\b`,
      'g',
    ),
    msg: `Circuits return a promise in contracts from Compact 0.35 and later (${COMPILER} too): \`const result = await contract.circuits.increment(ctx)\` (TS2339 \`Property 'context' does not exist on type 'Promise<CircuitResults<…>>'\` without it).`,
  },
];

// Checks that need more than one line; their messages are shared with --explain.
const FILE_RULES = {
  'connector-enable': `\`enable()\` is the dapp-connector-api 1.x–3.0 API. In 4.x (${DCA} in the network set) the object at \`window.midnight.<wallet id>\` is an \`InitialAPI\`: call \`await initial.connect(networkId)\` (for example \`connect('preprod')\`), which returns the \`ConnectedAPI\` (TS2339 \`Property 'enable' does not exist on type 'InitialAPI'\` once the package's types load).`,
  'window-midnight-declaration': `dapp-connector-api 4.0.1 declares \`window.midnight\` as \`{ [key: string]: InitialAPI }\`, and a \`Window\` declaration with any other type fails with TS2717 (\`Subsequent property declarations must have the same type\`). ${DCA} declares a global \`var midnight\` instead and the conflict goes away: install \`@midnightntwrk/dapp-connector-api\` ${DCA} and drop your own declaration.`,
  'connector-nodenext': `\`dapp-connector-api\` 4.0.1 and older re-export \`./api\`, \`./errors\` and \`./globals\` without file extensions, and TypeScript's NodeNext (and Node16) resolution doesn't load them. \`window.midnight\` is then undeclared (TS2339), and with \`skipLibCheck\` every type the package exports (\`InitialAPI\`, \`ConnectedAPI\` …) is silently \`any\`, so wrong wallet calls compile; without \`skipLibCheck\`, tsc reports TS2834 inside the package. Fixed in 4.1.0 (midnightntwrk/midnight-dapp-connector-api#61), the network set's version: install \`@midnightntwrk/dapp-connector-api\` ${DCA}, whose \`dist/index.d.ts\` imports \`./api.js\`.`,
  'circuit-context-positional': `\`createCircuitContext\` takes one options object in compact-runtime 0.20 and later (${CRT} in the network set; TS2554 \`Expected 1 arguments, but got 4.\`): \`createCircuitContext({ circuitId: 'increment', contractAddress, coinPublicKeyOrZswapState: coinPublicKey, contractState: currentContractState.data, privateState })\`.`,
  'balance-with-keys': `Wallet SDK 2 balances with the keys the wallet was started with: \`balanceUnboundTransaction(tx, { ttl })\` takes two arguments (TS2554 \`Expected 2 arguments, but got 3.\`). Drop the secret-keys argument.`,
  'sign-recipe-sync': '`signRecipe` wants a signer that returns a promise, and wallet SDK 2\'s keystore `signData` is synchronous (TS2739 `… is missing the following properties from type \'Promise<…>\'`). Pass `(payload) => keystore.signDataAsync(payload)`.',
  'providers-config': `Midnight.js ${MJS} provider sets carry a \`config\` (TS2741 \`Property 'config' is missing in type …\`): add ${CONFIG_FORM}. It replaces \`setNetworkId\`.`,
  'wallet-provider-literal': `A \`WalletProvider\` in Midnight.js ${MJS} declares the ledger eras it serves (TS2741 \`Property 'supportedEras' is missing … 'WalletProvider'\`). Write the ledger 9 wallet (\`balanceTx\`, \`getCoinPublicKey\`, \`getEncryptionPublicKey\`) and wrap it: \`createLedger9WalletProvider(wallet)\`, from \`@midnightntwrk/midnight-js-types\`.`,
  'midnight-provider-literal': `A \`MidnightProvider\` in Midnight.js ${MJS} declares the ledger eras it serves (TS2741 \`Property 'supportedEras' is missing … 'MidnightProvider'\`). Build it from your submit function: \`createLedger9MidnightProvider((tx) => wallet.submitTx(tx))\`, from \`@midnightntwrk/midnight-js-types\`.`,
  'state-read-data': `A contract-state read in Midnight.js 5.0 and later holds serialized state, not \`data\` (TS2339 \`Property 'data' does not exist on type 'ContractStateAndParametersRead'\`, or \`'PositionedRecord<ContractStateRead>'\` from \`contractStateObservable\`). Decode it with compact-runtime's \`ContractState\`: \`ledger(read.contractState.deserialize({ v9: ContractState }).data)\`.`,
  'compact-runtime-scope': `Use \`@midnight-ntwrk/compact-runtime\` (${CRT}): it is the name compiled contracts import (Compact ${COMPILER} writes \`import * as __compactRuntime from '@midnight-ntwrk/compact-runtime'\`), so an \`@midnightntwrk/compact-runtime\` copy is a second runtime, not the one your contract uses.`,
};
const rule = (id) => SHAPE_RULES.find((r) => r.id === id)?.msg ?? SOURCE_RULES.find((r) => r.id === id)?.msg ?? FILE_RULES[id];

// ---------- helpers ----------
const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
const closest = (name, pool, max = 3) =>
  [...new Set(pool)]
    .map((n) => [n, lev(name.toLowerCase(), n.toLowerCase())])
    .filter(([n, d]) => d <= Math.max(2, Math.floor(name.length / 4)) || n.toLowerCase().includes(name.toLowerCase()))
    .sort((a, b) => a[1] - b[1])
    .slice(0, max)
    .map(([n]) => n);
const has = (spec, name) => (CUR[spec] ?? []).includes(name);
// Where to import a name from: ledger 9 and the public entry points first, ledger 8 / v1 / effect internals last.
const rank = (s) => [
  /(?:^|\/)v8\b|ledger-v8|onchain-runtime-v3|\/v1\b/.test(s) ? 1 : 0,
  /effect|testing|\/ledger\/v9/.test(s) ? 1 : 0,
  s === '@midnightntwrk/midnight-js-protocol/v9' || s === '@midnight-ntwrk/compact-runtime' ? 0 : /^@midnightntwrk\/ledger-v9$|^@midnightntwrk\/midnight-js\//.test(s) ? 2 : 1,
  s.split('/').length,
];
const byRank = (a, b) => {
  const [x, y] = [rank(a), rank(b)];
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return a.localeCompare(b);
};
const whereCurrent = (name) => Object.keys(CUR).filter((s) => has(s, name)).sort(byRank);
// [{ spec, gen }] for every older generation that exported the name, newest first.
const whereLegacy = (name) => GENS.flatMap((g) => Object.keys(g.modules).filter((s) => g.modules[s].includes(name)).map((spec) => ({ spec, gen: g })));
const vparts = (v) => v.split('-')[0].split('.').map(Number);
function vcmp(a, b) {
  const [x, y] = [vparts(a), vparts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return a.includes('-') === b.includes('-') ? 0 : a.includes('-') ? -1 : 1;
}
// Minimal npm range check: ^, ~, x/*, >=, exact. Returns undefined for ranges it doesn't parse.
function satisfies(v, range) {
  const r = range.trim();
  if (v.includes('-')) return false; // npm only picks prereleases when asked
  if (r === '*' || r === '' || r === 'latest' || r === 'x') return true;
  let m;
  if ((m = r.match(/^\^(\d+)\.(\d+)\.(\d+)$/))) {
    const [a, b, c] = m.slice(1).map(Number);
    const [x, y, z] = vparts(v);
    if (vcmp(v, `${a}.${b}.${c}`) < 0) return false;
    return a > 0 ? x === a : b > 0 ? x === 0 && y === b : x === 0 && y === 0 && z === c;
  }
  if ((m = r.match(/^~(\d+)\.(\d+)\.(\d+)$/))) {
    const [a, b] = m.slice(1).map(Number);
    const [x, y] = vparts(v);
    return x === a && y === b && vcmp(v, m[0].slice(1)) >= 0;
  }
  if ((m = r.match(/^(\d+)(?:\.(\d+|x|\*))?(?:\.(x|\*))?$/)) && (m[2] === undefined || /x|\*/.test(m[2] ?? '') || m[3])) {
    const [x, y] = vparts(v);
    return x === Number(m[1]) && (m[2] === undefined || /x|\*/.test(m[2]) || y === Number(m[2]));
  }
  if ((m = r.match(/^>=\s*(\d+\.\d+\.\d+)$/))) return vcmp(v, m[1]) >= 0;
  return undefined;
}
// What npm installs for a range: the `latest` tag if it satisfies the range, else the highest match.
function resolveRange(info, range) {
  if (!info) return undefined;
  if (info.latest && satisfies(info.latest, range)) return info.latest;
  const ok = info.versions.filter((v) => satisfies(v, range) === true).sort(vcmp);
  return ok.length ? ok[ok.length - 1] : undefined;
}
const parseVersion = (spec) => spec.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/)?.[0];

// A package, as named in a dependency or an import: what's wrong with it, if anything (the scope move aside).
function packageProblem(name) {
  const short = shortOf(name);
  if (THIRD_PARTY[name]) return { kind: 'missing', msg: `\`${name}\` ${THIRD_PARTY[name]}.` };
  if (name.startsWith('@midnight/')) return { kind: 'missing', msg: `\`${name}\` isn't on npm (404): there is no \`@midnight\` scope. Midnight.js, the wallet SDK and the DApp connector are \`@midnightntwrk/…\`, compact-runtime is \`@midnight-ntwrk/compact-runtime\`; for the ledger use ${LEDGER9}.` };
  if (!PKGS[name]) {
    const near = closest(short, Object.keys(PKGS).filter((n) => n.startsWith('@midnightntwrk/')).map(shortOf));
    const similar = near.length ? ` Real packages with a similar name: ${near.map((n) => `\`@midnightntwrk/${n}\``).join(', ')}.` : '';
    if ((IDX.missing ?? []).includes(name)) {
      return { kind: 'missing', msg: `\`${name}\` isn't on npm (npm install: 404 Not Found; checked ${IDX.generated}).${NOT_ON_NPM[short] ? ` ${NOT_ON_NPM[short]}` : similar}` };
    }
    if (PKGS[twin(name)]) return { kind: 'missing', msg: `\`${name}\` isn't on npm; the package is published as \`${twin(name)}\`.` };
    return { kind: 'unknown', msg: `\`${name}\` isn't a package this index knows (generated ${IDX.generated}); check it with \`npm view ${name}\`.${similar}` };
  }
  if (LEGACY_PACKAGES[short]) return { kind: 'legacy', msg: `\`${name}\` is ${LEGACY_PACKAGES[short]}.` };
  if (name === '@midnightntwrk/compact-runtime') return { kind: 'scope', msg: rule('compact-runtime-scope') };
  return null;
}

// A module specifier as written: the findings for it (scope move first), and the network-set specifier its
// names should be looked up in (null when there is none).
function moduleProblems(spec) {
  const pkg = pkgOf(spec);
  const msgs = [];
  const sm = scopeMove(pkg);
  if (sm) msgs.push(scopeMsg(pkg, sm));
  else {
    const p = packageProblem(pkg);
    if (p) {
      msgs.push(p.msg);
      if (p.kind !== 'scope') return { msgs, resolved: null };
    }
  }
  const target = sm ? twin(spec) : spec;
  if (CUR[target]) return { msgs, resolved: target };
  if (CUR[twin(target)]) return { msgs, resolved: twin(target) };
  const sub = spec.slice(pkg.length + 1);
  const owners = [pkgOf(target), twin(pkgOf(target))].filter((p) => Object.keys(CUR).some((s) => pkgOf(s) === p));
  if (sub && owners.length) {
    const owner = owners[0];
    const moved = sub === 'ledger' ? `${owner}/v9` : `${owner}/v9/${sub}`;
    const had = GENS.find((g) => g.modules[spec] || g.modules[twin(spec)]);
    const hadSpec = had && (had.modules[spec] ? spec : twin(spec));
    const hadNote = had ? ` (${had.name}'s \`${pkgOf(hadSpec)}\` had it)` : '';
    if (CUR[moved]) {
      msgs.push(`\`${owner}\` has no \`./${sub}\` subpath${hadNote}: the ledger 9 ${sub === 'ledger' ? 'API' : sub} is \`${moved}\` (5.0.1 and ${MJS}). tsc: TS2307 Cannot find module; Node: ERR_PACKAGE_PATH_NOT_EXPORTED (Package subpath './${sub}' is not defined by "exports"). Import from \`${moved}\`.`);
      return { msgs, resolved: moved };
    }
    const subs = Object.keys(CUR).filter((s) => pkgOf(s) === owner);
    const extra = sub === 'network-id' ? ` midnight-js 5.0 removed the network ID module: pass ${CONFIG_FORM}.` : '';
    msgs.push(`\`${owner}\` doesn't export the subpath \`./${sub}\`${hadNote} (Node: ERR_PACKAGE_PATH_NOT_EXPORTED). Its entry points: ${subs.slice(0, 8).map((s) => `\`${s}\``).join(', ')}${subs.length > 8 ? ' …' : ''}.${extra}`);
    return { msgs, resolved: null };
  }
  return { msgs, resolved: null }; // a real package outside the indexed set (e.g. DID or credential packages)
}

// A named import: what's wrong with it, if anything. lookup is the network-set specifier from moduleProblems.
function nameProblem(lookup, name) {
  if (!lookup || has(lookup, name)) return null;
  const pkg = pkgOf(lookup);
  const ver = CURV[pkg] ? ` ${CURV[pkg]}` : '';
  if (RENAMES[name]) return `\`${name}\` isn't exported by \`${lookup}\`${ver}: ${RENAMES[name]}.`;
  const elsewhere = whereCurrent(name);
  const before = whereLegacy(name);
  if (elsewhere.length) {
    const same = elsewhere.filter((s) => pkgOf(s) === pkg && rank(s)[0] === 0);
    const best = (same.length ? same : elsewhere).slice(0, 2);
    const here = before.find((b) => b.spec === lookup || twin(b.spec) === lookup);
    const was = here ? ` (${here.gen.name}'s ${pkgOf(here.spec)} ${here.gen.versions[pkgOf(here.spec)] ?? ''} exported it there)`.replace(' )', ')') : '';
    return `\`${name}\` isn't exported by \`${lookup}\`${ver}${was}. Import it from ${best.map((s) => `\`${s}\``).join(' or ')}.`;
  }
  const near = closest(name, CUR[lookup]);
  const has_ = near.length ? ` \`${lookup}\` has ${near.map((n) => `\`${n}\``).join(', ')}.` : '';
  if (before.length) {
    const b = before[0];
    return `\`${name}\` was exported by \`${b.spec}\` in ${b.gen.name}'s set (${pkgOf(b.spec)} ${b.gen.versions[pkgOf(b.spec)] ?? ''}) and no network-set package has it now.${has_}`;
  }
  return `No Midnight package exports \`${name}\`, in the network set or the ${GENS.length} generations before it (${GENS.map((g) => g.name).join(', ')}).${near.length ? has_ : ' It looks invented.'}`;
}

// ---------- --explain ----------
function explain(text) {
  const out = [];
  const t = text.replace(/\s+/g, ' ');
  let m;
  // tsc: no exported member / did you mean / declared locally / Node ESM: does not provide an export
  for (const re of [
    /Module ['"]{1,2}(@midnight-?ntwrk\/[^'"]+)['"]{1,2} has no exported member(?: named)? '([^']+)'/g,
    /['"]{1,2}(@midnight-?ntwrk\/[^'"]+)['"]{1,2} has no exported member named '([^']+)'/g,
    /Module ['"]{1,2}(@midnight-?ntwrk\/[^'"]+)['"]{1,2} declares '([^']+)' locally, but it is not exported/g,
    /requested module '(@midnight-?ntwrk\/[^']+)' does not provide an export named '([^']+)'/g,
  ]) {
    while ((m = re.exec(t))) {
      const mp = moduleProblems(m[1]);
      out.push(...mp.msgs);
      out.push(nameProblem(mp.resolved, m[2]) ?? `\`${m[1]}\` does export \`${m[2]}\` in the network set: the installed version is a different one. Check \`npm ls ${pkgOf(m[1])}\` against ${TOOLCHAIN}.`);
    }
  }
  for (const re of [/Cannot find module '(@midnight-?ntwrk\/[^']+)'/g, /Cannot find package '(@midnight-?ntwrk\/[^']+)'/g]) {
    while ((m = re.exec(t))) {
      const mp = moduleProblems(m[1]);
      out.push(...(mp.msgs.length ? mp.msgs : [`\`${m[1]}\` exists in the network set; it just isn't installed. Add \`${pkgOf(m[1])}\` at version ${CURV[pkgOf(m[1])] ?? 'the support-matrix version'}.`]));
    }
  }
  if ((m = t.match(/Package subpath '([^']+)' is not defined by "exports" in .*?node_modules\/(@midnight-?ntwrk\/[^/]+)\//))) {
    const mp = moduleProblems(`${m[2]}/${m[1].replace(/^\.\//, '')}`);
    out.push(...(mp.msgs.length ? mp.msgs : [`\`${m[2]}\` has no \`${m[1]}\` entry point.`]));
  }
  if ((m = t.match(/No matching version found for (@midnight-?ntwrk\/[a-z0-9-]+)@([^\s.]+(?:\.[^\s.]+)*)\.?/))) {
    const [name, ver] = [m[1], m[2].replace(/\.$/, '')];
    const sm = scopeMove(name);
    if (sm && !sm.same) out.push(scopeMsg(name, sm, ver));
    else {
      const info = PKGS[name];
      const near = info ? info.versions.filter((v) => !v.includes('-')).filter((v) => v.split('.')[0] === ver.split('.')[0]).slice(-4) : [];
      out.push(`\`${name}@${ver}\` was never published.${near.length ? ` Published ${ver.split('.')[0]}.x versions: ${near.join(', ')}.` : ''} The network set uses ${CURV[name] ?? CURV[twin(name)] ?? info?.latest ?? 'the support-matrix version'}${CURV[twin(name)] && !CURV[name] ? `, as \`${twin(name)}\`` : ''}.`);
    }
  }
  if ((m = t.match(/404 Not Found - GET https:\/\/registry\.npmjs\.org\/(@midnight-?ntwrk)%2f([a-z0-9-]+)/)) || (m = t.match(/'(@midnight-?ntwrk)\/([a-z0-9-]+)@[^']*' is not in this registry/))) {
    out.push(packageProblem(`${m[1]}/${m[2]}`)?.msg ?? `\`${m[1]}/${m[2]}\` is on npm; check the spelling and the registry configuration (.npmrc).`);
  }
  if ((m = t.match(/Version mismatch: compiled code expects (\d+\.\d+\.\d+), runtime is (\d+\.\d+\.\d+)/))) {
    const [, want, got] = m;
    const by = COMPILER_FOR_RUNTIME[want] ? ` (Compact ${COMPILER_FOR_RUNTIME[want]} writes \`checkRuntimeVersion('${want}')\`)` : '';
    const fix = want === CRT
      ? `Install \`@midnight-ntwrk/compact-runtime\` ${CRT} exactly, the network set's, with Midnight.js ${MJS} (which depends on it)`
      : `The network set is Compact ${COMPILER} with compact-runtime ${CRT}: recompile with \`compact compile +${COMPILER}\` and install \`@midnight-ntwrk/compact-runtime\` ${CRT}`;
    out.push(`The contract was compiled for compact-runtime ${want}${by}, and ${got} is installed; the versions must match exactly. ${fix}. See ${TOOLCHAIN}.`);
  } else if (/Version mismatch: compiled code expects/.test(t)) out.push(`The compiled contract and the installed compact-runtime don't match. See ${TOOLCHAIN}.`);
  if (/checkRuntimeVersion is not a function/.test(t)) {
    out.push(`The installed \`@midnight-ntwrk/compact-runtime\` is older than the compiler that built the contract: it predates the version check that compiled contracts call on import (0.9.0 has none). Contracts from Compact ${COMPILER} need compact-runtime ${CRT}. Install exactly that, with Midnight.js ${MJS}, and see ${TOOLCHAIN}.`);
  }
  if (/unknown network ID: 109/.test(t)) out.push('An old-generation package (`@midnight-ntwrk/ledger` 4, `zswap` 4 or the old `@midnight-ntwrk/wallet`) is reading data from a newer one: the old reader takes the first byte of the `midnight:` tag (109 is `m`) as a network ID (midnight-wallet#162). Remove the old packages and use the network set.');
  if (/addIntent is not a function/.test(t)) out.push('An older `@midnight-ntwrk/ledger-v8` than midnight-js 4.1.1 expects is installed (often an `overrides` pin to 8.0.x): the wallet SDK calls `Transaction.fromParts(…).addIntent`, which 8.0.x lacks (servicedesk#81, #79). On midnight-js 4.x, remove the pin so ledger-v8 is 8.1.x. That is the midnight-js 4.x generation, though: the networks now run ledger 9 with Midnight.js ' + MJS + ' and `@midnightntwrk/wallet-sdk` ' + WSDK + ': see ' + TOOLCHAIN + '.');
  if (/setContractAddress is not a function/.test(t)) out.push('A custom private-state provider is missing `setContractAddress`, which `PrivateStateProvider` has required since midnight-js 3.1.0 (midnight-js#853). Implement the whole interface or use `levelPrivateStateProvider`.');
  if (/pendingOutputs\.values\.map is not a function/.test(t)) out.push(`Two reported causes; check both. An old shielded wallet: midnight-wallet#648 hits it with \`@midnight-ntwrk/wallet-sdk-shielded\` 2.1.0 once the wallet has a pending output; the network set has \`@midnightntwrk/wallet-sdk\` ${WSDK} (shielded ${cv('wallet-sdk-shielded')}) (\`npm ls\` the shielded package). And Node 20: the docs give it as the Node 20 crash signature and require Node 22 (midnight-docs#1135) (\`node --version\`).`);
  if (/npm\.pkg\.github\.com/.test(t) && /(Invalid authentication|E401|E403|401|403)/.test(t)) out.push('The Midnight scope is pointed at GitHub Packages (in .npmrc or .yarnrc.yml). The packages are on public npm; remove that registry setting.');
  if (/Property 'midnight' does not exist on type 'Window/.test(t) || /dapp-connector-api\/dist\/index\.d\.ts.*TS2834/.test(t)) out.push(rule('connector-nodenext'));
  if (/Property 'midnight' must be of type '\{ \[key: string\]: InitialAPI; \}'/.test(t)) out.push(rule('window-midnight-declaration'));
  if (/Property 'enable' does not exist on type 'InitialAPI'/.test(t)) out.push(rule('connector-enable'));
  if (/Constructor of class 'WalletFacade' is private/.test(t)) out.push(rule('new-wallet-facade'));
  if (/Property 'walletBalance' does not exist/.test(t)) out.push(rule('dust-wallet-balance'));
  if (/Type 'ProofProvider' is not generic/.test(t)) out.push(rule('generic-proof-provider'));
  if (/Property 'data' does not exist on type 'ChargedState'/.test(t)) out.push(rule('charged-state-data'));
  if (/Type '\(\) => Promise<[^>]*>' is not assignable to type '\(\) => string'/.test(t)) out.push(rule('async-key-getter'));
  if (/not assignable to parameter of type 'UnshieldedSecretKey'/.test(t)) out.push(rule('create-keystore-raw-key'));
  if (/Property 'startWithSecretKeys?' does not exist on type '(?:ShieldedWalletClass|DustWalletClass)'/.test(t)) out.push(rule('start-with-secret-keys'));
  if (/Property '(?:currentQueryContext|currentPrivateState|currentZswapLocalState)' does not exist on type 'CircuitContext/.test(t)) out.push(rule('circuit-context-fields'));
  if (/does not exist on type 'Promise<ConstructorResult</.test(t)) out.push(rule('initial-state-sync'));
  if (/does not exist on type 'Promise<CircuitResults</.test(t)) out.push(rule('circuit-call-sync'));
  if (/Property 'config' is missing in type .*'MidnightProviders</.test(t)) out.push(rule('providers-config'));
  if (/is missing the following properties from type 'Promise<Readonly<\{ tag: SignatureKind/.test(t)) out.push(rule('sign-recipe-sync'));
  if (/Property 'supportedEras' is missing in type .*'WalletProvider'/.test(t)) out.push(rule('wallet-provider-literal'));
  if (/Property 'supportedEras' is missing in type .*'MidnightProvider'/.test(t)) out.push(rule('midnight-provider-literal'));
  if (/Property 'data' does not exist on type '(?:ContractStateAndParametersRead|ContractStateRead|PublicStatesRead|PositionedRecord<ContractStateRead>)'/.test(t)) out.push(rule('state-read-data'));
  if (/'walletProvider' does not exist in type 'Partial<LevelPrivateStateProviderConfig>/.test(t)) {
    out.push('`levelPrivateStateProvider` takes no `walletProvider`. It needs `privateStoragePasswordProvider` (a function returning the password that encrypts the store) and `accountId` (for example the wallet\'s coin public key), plus an optional `privateStateStoreName`.');
  }
  if (/LevelPrivateStateProviderConfig, "privateStoragePasswordProvider" \| "accountId">/.test(t) && !/'walletProvider'/.test(t)) {
    out.push('`levelPrivateStateProvider` requires `privateStoragePasswordProvider` (a function returning the store password) and `accountId` (for example the wallet\'s coin public key).');
  }
  return [...new Set(out)];
}

// ---------- local packages: workspace members and every package.json scanned ----------
const LOCAL = new Set();
function readJson(f) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return undefined;
  }
}
function expandWorkspace(root, pattern) {
  const parts = pattern.replace(/\/$/, '').split('/');
  let dirs = [root];
  for (const part of parts) {
    const next = [];
    for (const d of dirs) {
      if (part === '*' || part === '**') {
        try {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && !SKIP_DIRS.has(e.name)) next.push(path.join(d, e.name));
        } catch {}
      } else next.push(path.join(d, part));
    }
    dirs = next;
  }
  return dirs;
}
function collectLocal(target) {
  for (let d = path.resolve(fs.statSync(target).isDirectory() ? target : path.dirname(target)); ; d = path.dirname(d)) {
    const pkg = readJson(path.join(d, 'package.json'));
    const ws = pkg && (Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages);
    if (ws) {
      for (const pat of ws) for (const dir of expandWorkspace(d, pat)) {
        const name = readJson(path.join(dir, 'package.json'))?.name;
        if (name) LOCAL.add(name);
      }
    }
    if (path.dirname(d) === d) break;
  }
}

// ---------- scanning ----------
const findings = [];
let usesConnector = false; // set when a scanned file imports or depends on dapp-connector-api
const connectorPins = []; // dapp-connector-api versions in the scanned package.json files
const nodeNextConfigs = []; // tsconfig files that resolve modules the NodeNext/Node16 way
const add = (file, line, msg, kind) => findings.push({ file, line, msg, kind });

function walk(p, files) {
  let st;
  try {
    st = fs.statSync(p);
  } catch {
    fail(`no such file or directory: ${p}`);
  }
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue;
      walk(path.join(p, e.name), files);
    }
  } else if (['package.json', '.npmrc', '.yarnrc.yml', '.yarnrc'].includes(path.basename(p)) || /^tsconfig.*\.json$/.test(path.basename(p)) || SOURCE_EXT.test(p)) files.push(p);
  return files;
}

// A scope registry for the Midnight packages: they're on public npm, and agents add these by mistake.
function checkRegistryConfig(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const yarn = file.endsWith('.yml');
  lines.forEach((l, i) => {
    const hit = yarn ? /^\s*["']?midnight-?ntwrk["']?\s*:/.test(l) || /npmScopes/.test(l) && /midnight/.test(lines.slice(i, i + 3).join(' ')) : /@midnight-?ntwrk:registry\s*=/.test(l);
    if (hit) add(file, i + 1, 'This points the Midnight scope at a custom registry. The packages are on public npm (registry.npmjs.org); a GitHub Packages registry here fails with 401/403 "Invalid authentication". Remove it.');
  });
}

// tsconfig: NodeNext/Node16 resolution can't load dapp-connector-api 4.0.1's types (reported after the scan, if the
// project uses the connector). `extends` isn't followed; a config that sets neither option is left alone.
// If the connector is installed next to the config, its index.d.ts decides: extensionless relative imports are the
// bug, `.js` ones the fix (midnight-dapp-connector-api#61, released in 4.1.0). Without an install, the pinned version does.
function installedConnector(fromDir) {
  for (let d = path.resolve(fromDir); ; d = path.dirname(d)) {
    for (const scope of ['@midnight-ntwrk', '@midnightntwrk']) {
      const dir = path.join(d, 'node_modules', scope, 'dapp-connector-api');
      const dts = path.join(dir, 'dist', 'index.d.ts');
      if (fs.existsSync(dts)) {
        const specs = [...fs.readFileSync(dts, 'utf8').matchAll(/(?:from|import)\s+['"](\.\.?\/[^'"]+)['"]/g)].map((x) => x[1]);
        return { version: readJson(path.join(dir, 'package.json'))?.version, broken: specs.some((x) => !/\.(?:m|c)?js$|\.json$/.test(x)) };
      }
    }
    if (path.dirname(d) === d) return null;
  }
}
function checkTsconfig(file) {
  const text = fs.readFileSync(file, 'utf8');
  let cfg;
  try {
    cfg = JSON.parse(text.replace(/\/\*[\s\S]*?\*\/|(^|[^:"])\/\/.*$/gm, '$1').replace(/,(\s*[}\]])/g, '$1'));
  } catch {
    return;
  }
  const o = cfg?.compilerOptions ?? {};
  const res = String(o.moduleResolution ?? (/^node(16|next)$/i.test(String(o.module ?? '')) ? o.module : '')).toLowerCase();
  if (res === 'nodenext' || res === 'node16') {
    const line = text.split('\n').findIndex((l) => /"moduleResolution"|"module"/.test(l) && /node(16|next)/i.test(l)) + 1;
    nodeNextConfigs.push({ file, line });
  }
}

function checkPackageJson(file) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return;
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
  const text = fs.readFileSync(file, 'utf8').split('\n');
  const lineOf = (name) => text.findIndex((l) => l.includes(`"${name}"`)) + 1;
  const names = Object.keys(deps).filter((n) => SCOPES.some((s) => n.startsWith(s)) || n.startsWith('@midnight/') || THIRD_PARTY[n]);
  for (const n of names) if (shortOf(n) === 'dapp-connector-api') connectorPins.push(parseVersion(String(deps[n])) ?? '');
  for (const name of names) {
    const range = String(deps[name]);
    if (LOCAL.has(name) || /^(workspace|file|link|portal):/.test(range)) continue;
    const sm = scopeMove(name);
    if (sm) {
      add(file, lineOf(name), scopeMsg(name, sm, /^\d/.test(range.trim()) ? parseVersion(range) : undefined), 'scope');
      if (!sm.same) continue;
    }
    const p = packageProblem(name);
    if (p) {
      add(file, lineOf(name), p.msg);
      continue;
    }
    const info = PKGS[name] ?? PKGS[twin(name)];
    const ver = parseVersion(range);
    if (!info || !ver || /^(file|link|workspace|git|https?):/.test(range)) continue;
    const exact = /^\d/.test(range.trim()) || range.trim().startsWith('=');
    const setName = CURV[name] ? name : CURV[twin(name)] ? twin(name) : name;
    if (exact && !info.versions.includes(ver)) {
      const near = info.versions.filter((v) => !v.includes('-') && v.split('.')[0] === ver.split('.')[0]).slice(-4);
      add(file, lineOf(name), `\`${name}@${ver}\` was never published (npm install: No matching version found).${near.length ? ` Published ${ver.split('.')[0]}.x versions: ${near.join(', ')}.` : ''} The network set uses ${CURV[setName] ?? info.latest}${setName !== name ? ` (\`${setName}\`)` : ''}.`);
      continue;
    }
    const want = CURV[setName];
    if (!want) continue;
    const walletFix = /^wallet-sdk-/.test(shortOf(name)) ? ` Install the wallet SDK as one set instead: \`@midnightntwrk/wallet-sdk\` "${WSDK}" (it brings ${shortOf(name)} ${want}).` : '';
    if (!exact) {
      const got = resolveRange(info, range);
      const [gMaj, gMin] = got ? vparts(got) : [];
      const [wantMaj, wantMin] = vparts(want);
      if (got && (gMaj < wantMaj || (gMaj === wantMaj && gMin < wantMin))) {
        const why = got === info.latest
          ? `npm installs the \`latest\` tag (${info.latest}) whenever it fits the range, and that tag lags behind`
          : `the range stops below ${want}`;
        add(file, lineOf(name), `\`${name}\`: "${range}" installs ${got}, not the network set's ${want}: ${why}.${walletFix || ` Pin "${want}".`}`);
        continue;
      }
    }
    const [vMaj, vMin] = ver.split('.').map(Number);
    const [wMaj, wMin] = want.split('.').map(Number);
    if (vMaj < wMaj || (vMaj === 0 && wMaj === 0 && vMin < wMin)) {
      const runtimeNote = shortOf(name) === 'compact-runtime'
        ? ` A contract from Compact ${COMPILER} needs compact-runtime ${CRT} exactly; with another runtime it fails on import with \`Version mismatch: compiled code expects ${CRT}, runtime is ${ver}\` (with a much older one, \`checkRuntimeVersion is not a function\`).`
        : '';
      add(file, lineOf(name), `\`${name}\` ${range} is an older generation than the network set's ${want}; its API differs (the import findings show where).${runtimeNote}${walletFix} See ${TOOLCHAIN} for the full set to pin.`);
    }
  }
  const both = names.filter((n) => names.includes(twin(n)) && n.startsWith('@midnight-ntwrk/'));
  for (const n of both) add(file, lineOf(twin(n)), `\`${n}\` and \`${twin(n)}\` are both listed: two copies of the same package, which breaks \`instanceof\` checks between them. Keep one scope.`);
}

// The text between the bracket at `open` and its match (strings and comments aren't parsed; good enough here).
function enclosed(src, open) {
  const [o, c] = src[open] === '(' ? ['(', ')'] : ['{', '}'];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === o) depth++;
    else if (src[i] === c && --depth === 0) return { start: open + 1, end: i, text: src.slice(open + 1, i) };
  }
  return { start: open + 1, end: src.length, text: src.slice(open + 1) };
}
// Top-level pieces of a bracket's contents, split at commas.
function topLevel(text) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
// The keys at the top level of an object literal's text (`a: …`, `a,` shorthand, `a(…) {` methods, `...spread`).
const keysOf = (text) => topLevel(text).map((p) => p.trim().match(/^(\.\.\.|(?:async\s+)?([A-Za-z_$][\w$]*))/)).filter(Boolean).map((k) => (k[1] === '...' ? '...' : k[2]));

// import … from 'x' | export … from 'x' | import('x') | require('x'), with the named imports.
const IMPORT_RE = /(?:import\s+(type\s+)?([^'";]*?)\s+from\s+|export\s+(?:type\s+)?\{[^}]*\}\s+from\s+|import\s*\(\s*|require\s*\(\s*)['"]((?:@midnight-ntwrk|@midnightntwrk|@midnight|@openzeppelin-compact)\/[^'"]+)['"]/g;
function checkSource(file) {
  const src = fs.readFileSync(file, 'utf8');
  if (/^import \* as __compactRuntime from /m.test(src.slice(0, 300))) return; // the Compact compiler's own output
  const lineAt = (i) => src.slice(0, i).split('\n').length;
  const isComment = (i) => /^\s*(\/\/|\*|\/\*)/.test(src.slice(src.lastIndexOf('\n', i - 1) + 1, i + 1));
  let m;
  IMPORT_RE.lastIndex = 0;
  while ((m = IMPORT_RE.exec(src))) {
    const clause = m[2] ?? '';
    const spec = m[3];
    const line = lineAt(m.index + m[0].lastIndexOf(spec)); // where tsc reports it: the specifier
    if (LOCAL.has(pkgOf(spec))) continue;
    if (/[`'"]\s*$/.test(src.slice(src.lastIndexOf('\n', m.index - 1) + 1, m.index))) continue; // an import inside a string (a fixture or template)
    const { msgs, resolved } = moduleProblems(spec);
    for (const msg of msgs) add(file, line, msg, scopeMove(pkgOf(spec)) && msg === msgs[0] ? 'scope' : undefined);
    if (!resolved) continue;
    const braces = clause.match(/\{([^}]*)\}/);
    if (!braces) continue;
    const bracesAt = m.index + m[0].indexOf(braces[0]) + 1;
    let offset = 0;
    for (const raw of braces[1].split(',')) {
      const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();
      const at = bracesAt + offset + raw.indexOf(name);
      offset += raw.length + 1;
      if (!name || name === 'default') continue;
      const np = nameProblem(resolved, name);
      if (np) add(file, lineAt(at), np);
    }
  }
  const lines = src.split('\n');
  lines.forEach((l, i) => {
    if (/^\s*(\/\/|\*)/.test(l)) return;
    for (const r of SHAPE_RULES) if (r.re.test(l)) add(file, i + 1, r.msg);
  });
  for (const r of SOURCE_RULES) {
    r.re.lastIndex = 0;
    while ((m = r.re.exec(src))) if (!isComment(m.index + m[0].length - 1)) add(file, lineAt(m.index), r.msg);
  }
  // Calls whose arguments changed shape: (rule, call, where the call goes wrong inside its argument text, or -1).
  const extraArg = (allowed) => (args) => {
    const parts = topLevel(args);
    return parts.length > allowed ? parts.slice(0, allowed).join(',').length + 1 + (parts[allowed].length - parts[allowed].trimStart().length) : -1;
  };
  const CALLS = [
    ['circuit-context-positional', /\bcreateCircuitContext\s*(?:<[^>()]*>)?\s*\(/g, extraArg(1)],
    ['balance-with-keys', /\.balanceUnboundTransaction\s*\(/g, extraArg(2)],
    ['sign-recipe-sync', /\.signRecipe\s*\(/g, (args) => args.search(/\.signData\s*\(/)],
  ];
  for (const [id, re, where] of CALLS) {
    re.lastIndex = 0;
    while ((m = re.exec(src))) {
      if (isComment(m.index)) continue;
      const { start, text } = enclosed(src, m.index + m[0].length - 1);
      const at = where(text);
      if (at >= 0) add(file, lineAt(start + at), rule(id));
    }
  }
  // Object literals: a provider set without `config`, wallet / midnight providers written by hand.
  const LITERAL = /(?:[=(:,]|=>|\breturn)\s*\{/g;
  while ((m = LITERAL.exec(src))) {
    const open = m.index + m[0].length - 1;
    if (isComment(open)) continue;
    const { start, text } = enclosed(src, open);
    const keys = keysOf(text);
    const before = src.slice(Math.max(0, m.index - 60), m.index + m[0].length - 1);
    if (keys.includes('...') || keys.includes('supportedEras')) continue;
    if (['privateStateProvider', 'publicDataProvider', 'walletProvider', 'midnightProvider'].every((k) => keys.includes(k)) && !keys.includes('config')) {
      add(file, lineAt(open), rule('providers-config'));
    }
    const wrapped = /create(?:Ledger9WalletProvider|WalletProviderFromHandlers|Ledger9MidnightProvider|MidnightProviderFromHandlers)\s*\(\s*$/.test(before);
    if (wrapped) continue;
    if (keys.includes('balanceTx') && keys.includes('getCoinPublicKey')) add(file, lineAt(open), rule('wallet-provider-literal'));
    else if (keys.includes('submitTx') && /\bmidnightProvider\s*:\s*$|:\s*MidnightProvider\s*=\s*$/.test(before)) add(file, lineAt(open), rule('midnight-provider-literal'));
  }
  // `.data` on a contract-state read: a variable holding queryContractState(…) & co, or the observable's records.
  const reads = new Set();
  const READ = /\b(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*await\s+[\w$.]*\.(?:queryContractState|queryDeployContractState|queryZSwapAndContractState|watchForContractState)\s*\(/g;
  while ((m = READ.exec(src))) reads.add(m[1]);
  for (const v of reads) {
    const use = new RegExp(`\\b${v.replace(/\$/g, '\\$')}\\s*\\??\\.\\s*data\\b`, 'g');
    while ((m = use.exec(src))) if (!isComment(m.index)) add(file, lineAt(m.index), rule('state-read-data'));
  }
  const OBS = /\.contractStateObservable\s*\(/g;
  while ((m = OBS.exec(src))) {
    const tail = src.slice(m.index, m.index + 800);
    const cb = tail.match(/\(\s*([\w$]+)\s*(?::[^)]*)?\)\s*=>|\b([\w$]+)\s*=>/);
    const v = cb && (cb[1] ?? cb[2]);
    if (!v) continue;
    const use = new RegExp(`\\b${v.replace(/\$/g, '\\$')}\\s*\\??\\.\\s*data\\b`).exec(tail);
    if (use) add(file, lineAt(m.index + use.index), rule('state-read-data'));
  }
  // DApp connector: the old enable() call.
  if (/\bwindow\.midnight\b/.test(src)) {
    const enable = /\.enable\s*\(\s*\)/g;
    while ((m = enable.exec(src))) add(file, lineAt(m.index), rule('connector-enable'));
  }
  if (/['"]@midnight-?ntwrk\/dapp-connector-api['"]/.test(src)) usesConnector = true;
  // levelPrivateStateProvider({ … }): the config needs two fields and takes no walletProvider.
  const re = /levelPrivateStateProvider\s*(?:<[^>]*>)?\s*\(/g;
  while ((m = re.exec(src))) {
    const { start, text: argText } = enclosed(src, m.index + m[0].length - 1);
    if (!/\{/.test(argText)) continue; // config built elsewhere; tsc will say
    const required = { privateStoragePasswordProvider: /\bprivateStoragePasswordProvider\b/, accountId: /\baccountId\b/ };
    // A spread may bring the fields; then only the walletProvider check is safe.
    const missing = /\.\.\./.test(argText) ? [] : Object.keys(required).filter((k) => !required[k].test(argText));
    const wp = argText.search(/\bwalletProvider\b/);
    if (wp >= 0) add(file, lineAt(start + wp), '`levelPrivateStateProvider` takes no `walletProvider` (TS2353). It needs `privateStoragePasswordProvider` and `accountId` instead.');
    if (missing.length) add(file, lineAt(m.index), `\`levelPrivateStateProvider\` requires ${missing.map((k) => `\`${k}\``).join(' and ')} (midnight-js 4.x to ${MJS}; TS2345 without them): \`privateStoragePasswordProvider\` is a function returning the password that encrypts the store, \`accountId\` identifies the store (for example the wallet's coin public key).`);
  }
}

// ---------- main ----------
if (explainText !== undefined) {
  const out = explain(explainText);
  if (!out.length) {
    console.log('No explanation: this script only knows npm, tsc and Node errors about Midnight SDK packages. For compiler or proof-server errors see the other runbooks in runbooks/README.md.');
    process.exit(2);
  }
  for (const o of out) console.log(`- ${o}`);
  process.exit(0);
}

const files = (targets.length ? targets : ['.']).flatMap((t) => walk(t, []));
for (const t of targets.length ? targets : ['.']) collectLocal(t);
for (const f of files) if (path.basename(f) === 'package.json') {
  const name = readJson(f)?.name;
  if (name) LOCAL.add(name);
}
for (const f of files) {
  try {
    if (path.basename(f) === 'package.json') checkPackageJson(f);
    else if (['.npmrc', '.yarnrc.yml', '.yarnrc'].includes(path.basename(f))) checkRegistryConfig(f);
    else if (/^tsconfig.*\.json$/.test(path.basename(f))) checkTsconfig(f);
    else checkSource(f);
  } catch (e) {
    add(f, 0, `could not read: ${e.message}`);
  }
}
if (usesConnector) {
  const pinnedFixed = connectorPins.length > 0 && connectorPins.every((v) => v && vcmp(v, '4.1.0') >= 0);
  for (const c of nodeNextConfigs) {
    const inst = installedConnector(path.dirname(c.file));
    if (inst ? !inst.broken : pinnedFixed) continue; // the installed (or pinned) version has the fix
    add(c.file, c.line, `${inst ? `Installed: dapp-connector-api ${inst.version}, whose index.d.ts still imports without extensions. ` : ''}${rule('connector-nodenext')}`);
  }
}
const fileOrder = new Map(files.map((f, i) => [f, i]));
const uniq = [...new Map(findings.map((f) => [`${f.file}:${f.line}:${f.msg}`, f])).values()].sort(
  (a, b) => (fileOrder.get(a.file) ?? 0) - (fileOrder.get(b.file) ?? 0) || a.line - b.line,
);
// The scope move first: it is the change every older project needs, and it explains the most errors.
const moved = uniq.filter((f) => f.kind === 'scope');
if (moved.length) {
  console.log(`Scope: ${moved.length} import(s) or pin(s) use \`@midnight-ntwrk/\` names. The network set is installed as \`@midnightntwrk/…\` (Midnight.js ${MJS} and testkit-js ${TESTKIT} exist only there); only \`@midnight-ntwrk/compact-runtime\` ${CRT} keeps the old scope. Rename those first, then fix what is left below.\n`);
}
for (const f of uniq) console.log(`${f.file}:${f.line}: ${f.msg}`);
console.log(
  uniq.length
    ? `\n${uniq.length} finding(s) in ${new Set(uniq.map((f) => f.file)).size} of ${files.length} file(s), against the network set (Midnight.js ${MJS}, wallet SDK ${WSDK}, compact-runtime ${CRT}, dapp-connector-api ${DCA}; index ${IDX.generated}).`
    : `No problems found in ${files.length} file(s) (index ${IDX.generated}).`,
);
process.exit(uniq.length ? 2 : 0);
