#!/usr/bin/env node
// measure-deploy-cost.mjs — offline diagnostic: will this contract's deploy fit in one block?
//
// Reads the compiled verifier keys (<compiled-dir>/keys/*.verifier) produced by `compact compile`,
// builds a synthetic deploy transaction carrying every verifier key, and prices it with the
// ledger's own cost model against the network block limits. No wallet, node, indexer, proof
// server or API key needed. Nothing is signed or submitted.
//
// Setup (any empty directory):
//   npm i @midnight-ntwrk/ledger-v9@1.0.2      # the ledger midnight-js 5.0.1 uses; keys from Compact 0.36 or later
//   node measure-deploy-cost.mjs <compiled-dir> [--headroom 0.6] [--state-bytes N] [--params ledger-parameters-config.json]
//
// Exit codes: 0 = fits in one block, 3 = needs batching, 2 = bad input (usage, missing keys/,
// keys built for ledger 8, unreadable params file). Anything else (e.g. 1) is an unexpected crash,
// not a verdict.
//
// <compiled-dir> is the compiler output directory (the one containing contract/, keys/, zkir/).
// --params takes a midnight-node `res/<network>/ledger-parameters-config.json` to read the block
// limits from; without it the values below are used (node-2.1.101: the same on Mainnet, Preprod and
// Preview).
//
// Headroom: a tx can't use a whole block. Normal txs get at most 75% of block weight, minus
// on-initialize/inherent weight. On node 2.1.101 a deploy at 60.7% of bytesWritten was included and
// one at 64.7% rejected with "1010: Transaction would exhaust the block limits". Default 0.6.
// The synthetic deploy has an empty initial ledger state and no fee inputs, so it UNDER-estimates
// the real deploy by whatever the constructor writes to the ledger, plus what wallet balancing adds.
// --state-bytes N adds N to bytesWritten for that. The exact figure comes from batch-deploy.ts's dry
// run, which runs the constructor: use it whenever the estimate is close to the headroom.

import fs from 'node:fs';
import path from 'node:path';
import * as L from '@midnight-ntwrk/ledger-v9';

const MAINNET_LIMITS = {
  transactionByteLimit: 1_048_576n,
  // Block limits from midnight-node res/mainnet/ledger-parameters-config.json (times in picoseconds).
  block: {
    readTime: 2_000_000_000_000n,
    computeTime: 2_000_000_000_000n,
    blockUsage: 1_000_000n,
    bytesWritten: 50_000n,
    bytesChurned: 50_000_000n,
  },
};

const USAGE =
  'usage: node measure-deploy-cost.mjs <compiled-dir> [--headroom 0.6] [--state-bytes N] [--params ledger-parameters-config.json]\n' +
  'exit: 0 = fits, 3 = needs batching, 2 = bad input';
const NEEDS_BATCHING = 3;
const fail = (msg) => {
  console.error(msg);
  process.exit(2);
};

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) fail(`${name} needs a value\n${USAGE}`);
  args.splice(i, 2);
  return value;
};
const headroomArg = flag('--headroom', '0.6');
const headroom = Number(headroomArg);
if (!Number.isFinite(headroom) || headroom <= 0 || headroom > 1) fail(`--headroom must be in (0, 1], got '${headroomArg}'`);
// Same 0.1% granularity as the scaling in over(); avoids printing 55.00000000000001%.
const pct = Math.round(headroom * 1000) / 10;
const stateArg = flag('--state-bytes', '0');
if (!/^\d+$/.test(stateArg)) fail(`--state-bytes must be a whole number of bytes, got '${stateArg}'`);
const stateBytes = BigInt(stateArg);
const paramsFile = flag('--params', undefined);
const compiledDir = args[0];
if (!compiledDir) fail(USAGE);

const limits = structuredClone(MAINNET_LIMITS);
if (paramsFile) {
  let text;
  try {
    text = fs.readFileSync(paramsFile, 'utf8');
  } catch (e) {
    fail(`${paramsFile}: cannot read (${e.code ?? e.message})`);
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    fail(`${paramsFile}: not valid JSON (did curl save an error page? starts with: ${JSON.stringify(text.slice(0, 40))})`);
  }
  const p = json?.limits;
  const need = (v, key) => {
    if (v === undefined || v === null) fail(`${paramsFile}: missing ${key} (has the ledger-parameters-config format changed?)`);
    return BigInt(v);
  };
  if (!p) fail(`${paramsFile}: missing limits (has the ledger-parameters-config format changed?)`);
  limits.transactionByteLimit = need(p.transaction_byte_limit, 'limits.transaction_byte_limit');
  for (const k of Object.keys(limits.block)) limits.block[k] = need(p.block_limits?.[k], `limits.block_limits.${k}`);
}

const keysDir = path.join(compiledDir, 'keys');
const noKeys = `no *.verifier files in ${keysDir} — compile without --skip-zk first`;
if (!fs.existsSync(keysDir)) fail(noKeys);
const vks = fs
  .readdirSync(keysDir)
  .filter((f) => f.endsWith('.verifier'))
  .map((f) => ({ id: f.slice(0, -'.verifier'.length), vk: new Uint8Array(fs.readFileSync(path.join(keysDir, f))) }))
  .sort((a, b) => b.vk.length - a.vk.length);
if (vks.length === 0) fail(noKeys);
const LEDGER9_KEY = 'midnight:verifier-key[v7]:';
const LEDGER8_KEY = 'midnight:verifier-key[v6]:';
for (const { id, vk } of vks) {
  const tag = new TextDecoder().decode(vk.slice(0, LEDGER9_KEY.length));
  if (tag === LEDGER8_KEY) {
    fail(
      `${id}.verifier is a ledger 8 key ('${LEDGER8_KEY}'): it was built with Compact 0.35 or earlier, ` +
        'which no public network accepts now. Recompile with Compact 0.36 or later and run this again.',
    );
  }
  if (tag !== LEDGER9_KEY) {
    fail(`${id}.verifier doesn't start with '${LEDGER9_KEY}': not a ledger 9 verifier key, or a newer format this script doesn't know.`);
  }
}

// Uses the ledger's initial parameters for the cost model only; limits are checked against `limits`.
const params = L.LedgerParameters.initialParameters();
const ttl = () => new Date(Date.now() + 3_600_000);

const deployTx = (subset) => {
  const state = new L.ContractState();
  for (const { id, vk } of subset) {
    const op = new L.ContractOperation();
    op.verifierKey = vk;
    state.setOperation(id, op);
  }
  state.maintenanceAuthority = new L.ContractMaintenanceAuthority(
    [L.signatureVerifyingKey(L.sampleSigningKey())],
    1,
    0n,
  );
  return L.Transaction.fromParts('undeployed', undefined, undefined, L.Intent.new(ttl()).addDeploy(new L.ContractDeploy(state)));
};

const insertTx = (subset) => {
  const sk = L.sampleSigningKey();
  const updates = subset.map(
    ({ id, vk }) => new L.VerifierKeyInsert(id, new L.ContractOperationVersionedVerifierKey('v4', vk)),
  );
  let mu = new L.MaintenanceUpdate(L.sampleContractAddress(), updates, 0n);
  mu = mu.addSignature(0n, L.signData(sk, mu.dataToSign));
  return L.Transaction.fromParts('undeployed', undefined, undefined, L.Intent.new(ttl()).addMaintenanceUpdate(mu));
};

const measure = (tx) => ({ bytes: BigInt(tx.serialize().length), cost: tx.cost(params) });
// A deploy also writes the constructor's ledger state; --state-bytes stands in for it.
const measureDeploy = (tx) => {
  const m = measure(tx);
  return { ...m, cost: { ...m.cost, bytesWritten: m.cost.bytesWritten + stateBytes } };
};

// Returns the dimensions that exceed `factor` × limit.
const over = ({ bytes, cost }, factor) => {
  const scale = (v) => (v * BigInt(Math.round(factor * 1000))) / 1000n;
  const bad = [];
  if (bytes > scale(limits.transactionByteLimit)) bad.push(`txBytes ${bytes} > ${scale(limits.transactionByteLimit)}`);
  for (const [k, lim] of Object.entries(limits.block)) {
    if (cost[k] > scale(lim)) bad.push(`${k} ${cost[k]} > ${scale(lim)}`);
  }
  return bad;
};

// Largest prefix of `vks` (largest keys first) whose tx fits within headroom: a worst-case lower bound.
const maxFitting = (build, price) => {
  let n = 0;
  while (n < vks.length && over(price(build(vks.slice(0, n + 1))), headroom).length === 0) n++;
  return n;
};

const totalVkBytes = vks.reduce((a, { vk }) => a + vk.length, 0);
console.log(`circuits with verifier keys: ${vks.length}, total VK bytes: ${totalVkBytes}`);
console.log(`largest VK: ${vks[0].id} (${vks[0].vk.length} B), smallest: ${vks.at(-1).id} (${vks.at(-1).vk.length} B)`);

const full = measureDeploy(deployTx(vks));
console.log(`\nsingle deploy with ALL verifier keys${stateBytes > 0n ? ` (+${stateBytes} bytesWritten for constructor state)` : ''}:`);
console.log(`  tx bytes     ${full.bytes} (limit ${limits.transactionByteLimit})`);
for (const [k, lim] of Object.entries(limits.block)) console.log(`  ${k.padEnd(12)} ${full.cost[k]} (block limit ${lim})`);
const hardFail = over(full, 1);
if (hardFail.length > 0) {
  console.log(`\nRESULT: DOES NOT FIT in one block — exceeds: ${hardFail.join('; ')}`);
  console.log('        Fee computation (wallet balancing) fails with "exceeded block limit in transaction fee computation".');
} else if (over(full, headroom).length > 0) {
  console.log(`\nRESULT: under the raw block limit but over ${pct}% of it — the node will likely reject it with 1010 "Transaction would exhaust the block limits". Batch it.`);
} else {
  console.log('\nRESULT: fits in one block — a normal deployContract() should work.');
  if (headroom > 0.1 && over(full, headroom - 0.1).length > 0) {
    console.log(`        It is within 10 points of the ${pct}% headroom, and constructor state can tip it over.`);
    console.log('        Run batch-deploy.ts as a dry run: it prices the real deploy, constructor included.');
  }
}

const d = maxFitting(deployTx, measureDeploy);
const m = maxFitting(insertTx, measure);
const one = measure(insertTx([vks[0]]));
console.log(`\nbatch plan at ${pct}% of limits (worst case: largest keys first):`);
console.log(`  first deploy can carry at least ${d} verifier keys`);
console.log(`  a single-insert maintenance tx (submitInsertVerifierKeyTx) costs up to bytesWritten ${one.cost.bytesWritten} (largest key)`);
console.log(`  a multi-insert MaintenanceUpdate could carry up to ${m} keys per tx`);
const remaining = Math.max(0, vks.length - d);
console.log(`  => 1 deploy tx + at most ${remaining} single-insert txs (SDK path used by batch-deploy.ts)`);
console.log('  batch-deploy.ts fills in priority/compiled order, not largest-first, so it usually fits more keys');
process.exit(over(full, headroom).length > 0 ? NEEDS_BATCHING : 0);
