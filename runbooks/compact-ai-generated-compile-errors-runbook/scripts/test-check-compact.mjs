#!/usr/bin/env node
/**
 * test-check-compact.mjs: re-run the reproduction corpus (cases.json) against check-compact.mjs and,
 * optionally, against the compilers you have installed.
 *
 * Static (default): writes every case's contracts into a temporary directory and runs the static
 * scan on each. Files are judged by the target compiler (TARGET, the one every network needs): a
 * file it compiles must get no error-level finding (a false positive otherwise, whatever the file is
 * called); a file it rejects and the scan doesn't flag is left to --compile (reported, not a failure).
 * The contracts that compile but are still wrong (EXPECT_WARNING) must each get their warning, and no
 * other `right*` file may get one.
 *
 * --compile: also compiles every contract with each compiler recorded in the corpus that is installed
 * (`compact compile +<v> --skip-zk`) and reports any result that differs from the recorded one
 * (compiler drift: a new message, or code that now compiles or no longer does), plus any compiler
 * message `check-compact.mjs --explain` has no explanation for.
 *
 * Node >= 20, no install. Nothing outside the temporary directory is written.
 *
 *   node test-check-compact.mjs
 *   node test-check-compact.mjs --compile
 *   node test-check-compact.mjs --compile --only map-get,disclose-conditional
 *
 * Disclosure errors are all printed in one run; only the first error of a run is compared.
 *
 * Always: a fixed set of compiler messages whose explanation was once wrong (similar wording, a
 * different fix) is run through --explain, and each answer must contain the expected fix.
 *
 * Exit code: 0 = no false positives, every expected warning and explanation (and, with --compile, no
 *            drift and every message explained), 2 = at least one of those failed, 1 = could not run.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Node >= 20 is required (this is ${process.version})`);
  process.exit(1);
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECK = path.join(HERE, 'check-compact.mjs');
const argv = process.argv.slice(2);
const compile = argv.includes('--compile');
const onlyAt = argv.indexOf('--only');
const only = onlyAt >= 0 ? new Set((argv[onlyAt + 1] ?? '').split(',').filter(Boolean)) : undefined;
const unknown = argv.filter((a, i) => a !== '--compile' && a !== '--only' && !(onlyAt >= 0 && i === onlyAt + 1));
if (unknown.length || (only && !only.size)) {
  console.error(`unknown argument ${unknown[0] ?? '--only (needs slugs)'}\nusage: node test-check-compact.mjs [--compile] [--only slug,slug]`);
  process.exit(1);
}

// The compiler every network needs. cases.json records 0.31.1, 0.35.0 and 0.36.1 results too.
const TARGET = '0.37.0';
const corpus = JSON.parse(fs.readFileSync(path.join(HERE, 'cases.json'), 'utf8'));
if (only) {
  const missing = [...only].filter((s) => !corpus.cases.some((c) => c.slug === s));
  if (missing.length) { console.error(`no such case: ${missing.join(', ')}`); process.exit(1); }
  corpus.cases = corpus.cases.filter((c) => only.has(c.slug));
}
// The first error of a run: a later "potential witness-value disclosure" starts a second error.
const firstError = (m) => { const s = norm(m), k = 'potential witness-value disclosure must be declared', i = s.indexOf(k, 1); return (i > 0 ? s.slice(0, i) : s).trim(); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-compact-corpus-'));
const norm = (s) => String(s ?? '').replace(/\/(?:private\/)?(?:var|tmp)\/\S*?\/(?=[\w.-]+\/compiler\/|[\w.-]+\.compact)/g, '<dir>/');

function run(args, cwd) {
  return spawnSync(process.execPath, [CHECK, ...args], { encoding: 'utf8', cwd, timeout: 600_000 });
}
function compileOne(file, version) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-out-'));
  try {
    const r = spawnSync('compact', ['compile', `+${version}`, '--skip-zk', path.basename(file), out], { encoding: 'utf8', cwd: path.dirname(file), timeout: 600_000 });
    const lines = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l.trim() && !l.startsWith('Compiling'));
    const i = lines.findIndex((l) => l.startsWith('Exception:'));
    const message = i < 0 ? '' : [lines[i].replace(/^Exception: \S+ line \d+ char \d+:\s*/, ''), ...lines.slice(i + 1).filter((l) => /^\s/.test(l)).map((l) => l.trim())].join(' ').trim();
    return { exit: r.status, message, missing: r.status !== 0 && /not installed|no such version|couldn't find compiler|directory does not exist/i.test(lines.join(' ')) };
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

// Messages that look alike but need different fixes: [message, text the explanation must contain].
const EXPLAIN_EXPECT = [
  ['parse error: found "<" looking for an expression4, a generic argument, or ">"', '`<<` and `>>`'],
  ['parse error: found "<" looking for an expression', 'Angle-bracket casts'],
  ['parse error: found "{" looking for ";"', 'A witness has no body'],
  ['parse error: found "{" looking for ";", ",", "||", "&&", "==", "!=", "as", "+", "-", "*", "[", ".", "?", "=", "+=", "-=", "<", "<=", ">=", or ">"', 'no match or switch'],
  ['parse error: found "Misc" looking for "("', 'emit X(…)'],
  ['no compatible function named left is in scope at this call one function is incompatible with the supplied generic values supplied generic values: <> declared generics for function at <standard library>: <type, type>', 'left<A, B>'],
  ['no compatible function named merkleTreePathRoot is in scope at this call one function is incompatible with the supplied generic values supplied generic values: <> declared generics for function at <standard library>: <size, type>', 'merkleTreePathRoot<N, T>'],
  ['no compatible function named persistentCommit is in scope at this call one function is incompatible with the supplied generic values supplied generic values: <> declared generics for function at <standard library>: <type>', 'persistentCommit<T>(value, rand)'],
  ['no compatible function named rootOf is in scope at this call one function is incompatible with the supplied generic values supplied generic values: <size 10> declared generics for function at line 3 char 1: <type>', '<#N>'],
  ['no compatible function named tokenType is in scope at this call one function is incompatible with the supplied argument types supplied argument types: (struct ContractAddress<bytes: Bytes<32>>, Bytes<32>) declared argument types for function at <standard library>: (Bytes<32>, struct ContractAddress<bytes: Bytes<32>>)', 'wrong order'],
  ['no compatible function named ecMulGenerator is in scope at this call one function is incompatible with the supplied argument types supplied argument types: (Field) declared argument types for function at <standard library>: (JubjubScalar)', 'JubjubScalar'],
  ['parse error: found keyword "void" (which is reserved for future use) looking for a type', '`: []`'],
  ['parse error: found keyword "throw" (which is reserved for future use) looking for a statement or "}"', 'assert('],
  ['parse error: found keyword "event" (which is reserved for future use) looking for a program element or end of file', 'can\'t declare its own event types'],
  ['parse error: found keyword "event" (which is reserved for future use) looking for a const binding', 'rename it'],
  ['parse error: found keyword "export" looking for "ledger"', 'export sealed ledger'],
  ['expected first argument of persistentHash to have type Bytes<32> but received Field', 'must be Bytes<32>'],
  ['opaque type number is not supported', 'Opaque<"Uint8Array">'],
  ['mismatch between actual number 1 and declared number 2 of ADT parameters for Map', 'Map<K, V>'],
  ['mismatch between actual number 1 and declared number 2 of ADT parameters for HistoricMerkleTree', 'HistoricMerkleTree<depth, T>'],
  ['expected structure type, received JubjubPoint', 'jubjubPointX(p)'],
  ['expected equality-operator left operand type to be an ordinary Compact type but received ADT type Counter', 'ledger type'],
  ['parse error: found "Integer" looking for ",", ")", or a generic argument list', 'Uint<N>'],
  ['Uint width 0 is not between 1 and the maximum Uint width 248 (inclusive)', 'Uint<0>'],
  ['another binding found for send in the same scope at line 2 char 1', 'prefix'],
  ['a contract type cannot declare circuit double pure: a cross-contract call requires the called circuit to have a proof, and a pure circuit has none. To reuse pure logic from another contract, import its module', 'import its module'],
  ['contract implements failure: this contract exports a circuit named addTo, but it is declared pure, and a circuit declared in a contract type must have a proof', 'servicedesk#298'],
  ['cannot cast from type contract Treasury<deposit(Uint<128>): []> to type struct ContractAddress<bytes: Bytes<32>>', 'its own ledger field'],
  ['expected structure type, received contract Treasury<deposit(Uint<128>): []>', 'its own ledger field'],
  ['incompatible types Uint<0..256> and Uint<0..3> for relational operator', 'compact#856'],
  ['operation caller undefined for ledger field type Kernel', 'reads none'],
  ['unbound identifier keccak256', 'compact update 0.37'],
  ['language version 0.28.0 mismatch', '>= 0.29'],
  ['unbound identifier sha512', 'import CompactStandardLibrary'],
  ['error opening /tmp/x/Adder/compiler/contract-info.json; try (re)compiling Adder.compact', '0.37.0'],
  ['constructor cannot call kernel.claimUnshieldedCoinSpend but does so at <standard library> (called via constructor -> mintUnshieldedToken -> kernel.claimUnshieldedCoinSpend)', 'exported circuit called once after deployment'],
  ['constructor cannot call kernel.self but does so at line 5 char 24', 'read `kernel.self()` in the circuits'],
  ['constructor cannot emit event Misc but does so at line 6 char 3', 'can\'t emit events'],
  ['constructor cannot emit an event but emits event Misc at line 6 char 3', 'can\'t emit events'],
  ['constructor cannot call circuit deposit from external contract Treasury but does so at line 9 char 11', 'can\'t call another contract'],
  ['constructor cannot call external contracts but calls circuit deposit from external contract Treasury at line 9 char 11', 'can\'t call another contract'],
];
// Contracts that compile but are still wrong, and the warning each must get. The self-mint case's
// right.compact is the catalogue's fix, which the runtime check showed counts the receipt twice (NOTES).
const EXPECT_WARNING = {
  'ownpublickey-for-authorization/wrong.compact': 'ownpublickey-auth',
  'unshieldedbalance-in-conditional/wrong.compact': 'unshieldedbalance-compare',
  'checkroot-result-branched/wrong.compact': 'checkroot-branch',
  'merkle-path-not-bound/wrong.compact': 'merkle-path-unbound',
  'mint-unshielded-to-self-without-receive/right.compact': 'self-mint-received',
  'contract-implements-not-provable/wrong.compact': 'implements-unprovable',
  'contract-implements-not-provable/wrong2.compact': 'implements-unprovable',
  'contract-implements-through-helpers/wrong.compact': 'implements-unprovable',
};
// Rejected files and the rule the static scan must flag them with.
const EXPECT_RULE = {
  'constructor-forbidden-op/wrong.compact': 'constructor-forbidden-op',
  'constructor-forbidden-op/wrong2.compact': 'constructor-forbidden-op',
};
// Look-alikes: files that must not get this rule (the constructor is missing its `}` and the mint is in the next circuit).
const FORBID_RULE = {
  'constructor-forbidden-op/wrong4.compact': 'constructor-forbidden-op',
};

let wrongExplanations = 0;
for (const [msg, want] of EXPLAIN_EXPECT) {
  const e = run(['--explain', msg], HERE);
  if (e.status !== 0 || !e.stdout.includes(want)) {
    wrongExplanations++;
    console.log(`WRONG EXPLANATION for: ${msg}\n  expected it to contain: ${want}\n  got: ${e.stdout.trim()}`);
  }
}

const versions = Object.keys(corpus.compilers);
let falsePositives = 0, caught = 0, leftToCompile = 0, drift = 0, unexplained = 0;
let warned = 0, missedWarnings = 0, falseWarnings = 0, missedRules = 0, wrongRules = 0;
const skippedVersions = new Set();
try {
  for (const c of corpus.cases) {
    const dir = path.join(tmp, c.slug);
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, src] of Object.entries(c.extra_files ?? {})) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), src);
    }
    for (const [name, f] of Object.entries(c.files)) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, f.source);
      const r = run(['--json', file], dir);
      if (r.status === 1) throw new Error(`check-compact could not run on ${c.slug}/${name}: ${r.stderr}`);
      const findings = JSON.parse(r.stdout).files[0].findings;
      const errors = findings.filter((x) => x.severity === 'error');
      const rejected = f.results[TARGET]?.exit !== 0;
      const key = `${c.slug}/${name}`;
      if (EXPECT_RULE[key] && !findings.some((x) => x.rule === EXPECT_RULE[key])) { missedRules++; console.log(`MISSING RULE ${key}: expected ${EXPECT_RULE[key]}`); }
      if (FORBID_RULE[key] && findings.some((x) => x.rule === FORBID_RULE[key])) { wrongRules++; console.log(`WRONG RULE ${key}: ${FORBID_RULE[key]} must not fire`); }
      const expected = EXPECT_WARNING[key];
      if (expected) {
        if (findings.some((x) => x.rule === expected)) warned++;
        else { missedWarnings++; console.log(`NO WARNING ${c.slug}/${name}: expected ${expected}`); }
      } else if (name.startsWith('right') && findings.some((x) => x.severity === 'warning')) {
        falseWarnings++;
        console.log(`FALSE WARNING ${c.slug}/${name}: ${findings.filter((x) => x.severity === 'warning').map((x) => `${x.rule} at ${x.line}:${x.col}`).join(', ')}`);
      }
      if (!rejected && errors.length) {
        falsePositives++;
        console.log(`FALSE POSITIVE ${c.slug}/${name} (compiles with ${TARGET}): ${errors.map((e) => `${e.rule} at ${e.line}:${e.col}`).join(', ')}`);
      } else if (rejected) {
        if (errors.length) caught++; else leftToCompile++;
      }
      if (!compile) continue;
      for (const v of versions) {
        if (skippedVersions.has(v)) continue;
        const now = compileOne(file, v);
        if (now.missing) { skippedVersions.add(v); console.log(`compiler ${v} isn't installed; skipping it`); continue; }
        const then = f.results[v];
        if (!then) continue;
        if ((now.exit === 0) !== (then.exit === 0) || firstError(now.message) !== firstError(then.message)) {
          drift++;
          console.log(`DRIFT ${c.slug}/${name} [${v}]\n  recorded: exit ${then.exit} ${then.message}\n  now:      exit ${now.exit} ${now.message}`);
        }
        if (now.exit !== 0 && now.message) {
          const e = run(['--explain', now.message], dir);
          if (e.status === 2) { unexplained++; console.log(`UNEXPLAINED [${v}] ${c.slug}/${name}: ${now.message}`); }
          else if (e.status !== 0) { unexplained++; console.log(`EXPLAIN FAILED [${v}] ${c.slug}/${name} (exit ${e.status}, signal ${e.signal}): ${String(e.stderr || e.error || '').trim().split('\n')[0]}`); }
        }
      }
    }
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const files = corpus.cases.reduce((n, c) => n + Object.keys(c.files).length, 0);
console.log(`\n${corpus.cases.length} cases, ${files} files.`);
console.log(`Static scan (judged by ${TARGET}): ${caught} rejected files flagged, ${leftToCompile} left to --compile, ${falsePositives} false positive(s) on files that compile.`);
console.log(`Warnings: ${warned} of ${warned + missedWarnings} contracts that compile but are wrong get theirs, ${falseWarnings} on other right files.`);
console.log(`Rules: ${Object.keys(EXPECT_RULE).length - missedRules} of ${Object.keys(EXPECT_RULE).length} rejected files get their rule, ${wrongRules} look-alike(s) get a rule they must not.`);
console.log(`Explanations: ${EXPLAIN_EXPECT.length - wrongExplanations} of ${EXPLAIN_EXPECT.length} look-alike messages get the expected fix.`);
if (compile) console.log(`Compilers: ${drift} result(s) differ from the corpus, ${unexplained} message(s) without an explanation.`);
process.exitCode = falsePositives || missedWarnings || falseWarnings || missedRules || wrongRules || wrongExplanations || drift || unexplained ? 2 : 0;
