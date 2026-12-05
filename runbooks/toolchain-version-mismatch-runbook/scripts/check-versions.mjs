#!/usr/bin/env node
/**
 * check-versions.mjs: read-only diagnostic. Do this project's Midnight toolchain and package
 * versions match what the target network supports, and do the contract and midnight-js load
 * the same on-chain runtime?
 *
 * Every network runs ledger 9. Since 5 December 2026 the matrix set is compiler 0.37, runtime 0.22
 * and midnight-js 6 (`@midnightntwrk`); before that it was 0.36, 0.21 and midnight-js 5, which still
 * runs on ledger 9 when its parts agree and is reported as WARN. Projects built before the fork carry
 * the ledger 8 set (0.31.1, 0.16, midnight-js 4.1.1). --network picks the set from the matrix, and
 * the checks follow its era, so a network listed on ledger 8 again would still be checked as one.
 * What midnight-js accepts is read from the installed midnight-js-protocol's own dependencies.
 *
 * Run it against the DApp repo (the directory with node_modules). It reads files, runs
 * `compact --version` and `compact compile --version`, and fetches the docs support matrix.
 * With --proof-server / --rpc it also asks those for their versions. Nothing is written,
 * signed or submitted.
 *
 * Requirements: Node >= 20 (global fetch). No npm install. npm, pnpm and Yarn classic layouts;
 * Yarn Plug'n'Play is detected and its package checks are skipped.
 *
 * Usage:
 *   node check-versions.mjs --network preprod --project <dapp dir> --compiled <out>
 *   export BLOCKFROST_PROJECT_ID=<your project token>          # never pass it as an argument
 *   node check-versions.mjs --network mainnet --project <dapp dir> --compiled <out> \
 *     --proof-server http://localhost:6300 --rpc https://rpc.midnight-mainnet.blockfrost.io
 *
 *   --network       preview | preprod | mainnet (required)
 *   --project       directory containing node_modules (default: current directory)
 *   --compiled      compiler output directory: the second argument you gave `compact compile`,
 *                   the one containing contract/, keys/ and zkir/. Needed for the contract checks.
 *   --proof-server  proof server base URL; reads GET /version
 *   --rpc           node RPC URL; reads midnight_ledgerVersion and system_version
 *   --matrix        support-matrix.json path or URL (default: midnight-docs main, on purpose,
 *                   because the matrix changes with every release)
 *
 * Status words: OK; MISMATCH (a combination shown to break, or one that cannot load);
 * DIFFERS (not the tested version, not shown to break); WARN; INFO; SKIP.
 *
 * Exit code: 0 = no mismatch found, 2 = at least one MISMATCH,
 *            1 = could not run (bad arguments, unreadable matrix, or a crash). 1 is never a verdict.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const MATRIX_URL =
  'https://raw.githubusercontent.com/midnightntwrk/midnight-docs/main/docs/relnotes/support-matrix.json';
const NETWORKS = ['preview', 'preprod', 'mainnet'];
const USAGE =
  'usage: node check-versions.mjs --network <preview|preprod|mainnet> [--project <dir>] [--compiled <dir>] [--proof-server <url>] [--rpc <url>] [--matrix <file|url>]';
const RUNTIME = '@midnight-ntwrk/compact-runtime';
const ONCHAIN = '@midnight-ntwrk/onchain-runtime-v3';
// compact-runtime 0.19+ (compilers 0.34+) is built on this package instead. Ledger 9 networks run
// it; it is published under both scopes.
const ONCHAIN_V4 = '@midnightntwrk/onchain-runtime-v4';
const ONCHAIN_V4_OLD_SCOPE = '@midnight-ntwrk/onchain-runtime-v4';
// midnight-js 5 and 6 install compact-runtime 0.16.0 under this alias, for ledger 8 contracts.
const RUNTIME_L8_ALIAS = 'compact-runtime-ledger8';
// The ledger era each compact-runtime minor belongs to: midnight-js's RUNTIME_VERSION_TO_ERA,
// where 5.0.x has 0.16 and 0.21, and 6.0.0 has 0.16 and 0.22. Each midnight-js refuses a runtime its
// own table lacks (EraMismatchError 'unknown-artifact-runtime-version'); which one an installed
// midnight-js accepts is read from its midnight-js-protocol (sdkPlaces below), not from this table.
const RUNTIME_ERA = { '0.16': 8, '0.21': 9, '0.22': 9 };
const minorOf = (v) => String(v ?? '').split('.').slice(0, 2).join('.');
const eraOfRuntime = (v) => RUNTIME_ERA[minorOf(v)];
// A node's midnight_ledgerVersion: '=8.1.2' on ledger 8, '1.0.1 (tag: crate-ledger-9.1.0.1, …)'
// on ledger 9, where 1.0.1 is the crate version, not the ledger.
const nodeLedgerVersion = (s) => String(s ?? '').match(/crate-ledger-(\d+\.\d+\.\d+)/)?.[1] ?? fullVer(s);
const COMPACT_JS = '@midnight-ntwrk/compact-js';
// compact-js 4.0.0 and later (midnight-js 6) are published only under this scope.
const COMPACT_JS_NEW_SCOPE = '@midnightntwrk/compact-js';
const PROTOCOL = '@midnight-ntwrk/midnight-js-protocol';
// midnight-js 5.0.1 and later are also published under this scope, and 6.0.0 only under it.
const PROTOCOL_NEW_SCOPE = '@midnightntwrk/midnight-js-protocol';

// Blockfrost: the key comes from the environment, never from an argument, and is redacted
// from every line printed.
const KEY = process.env.BLOCKFROST_PROJECT_ID?.trim() ?? '';
const redact = (s) => (KEY ? String(s).split(encodeURIComponent(KEY)).join('<key>').split(KEY).join('<key>') : String(s));
const fail = (msg) => {
  console.error(redact(msg));
  process.exit(1);
};

if (Number(process.versions.node.split('.')[0]) < 20) fail(`Node >= 20 is required (this is ${process.version})`);

// ---------- arguments ----------
const args = process.argv.slice(2);
const opts = {};
const known = ['--network', '--project', '--compiled', '--proof-server', '--rpc', '--matrix'];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '-h' || a === '--help') {
    console.log(USAGE);
    process.exit(0);
  }
  if (!known.includes(a)) fail(`unknown argument '${a}'\n${USAGE}`);
  const v = args[i + 1];
  if (v === undefined || v === '' || v.startsWith('--')) fail(`${a} needs a value\n${USAGE}`);
  opts[a.slice(2)] = v;
  i++;
}
if (!opts.network) fail(USAGE);
if (!NETWORKS.includes(opts.network)) fail(`--network must be one of ${NETWORKS.join(', ')}, got '${opts.network}'`);
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const real = (p) => fs.realpathSync.native(p);
if (!isDir(opts.project ?? '.')) fail(`--project ${opts.project} is not a directory`);
const projectDir = real(path.resolve(opts.project ?? '.'));
let compiledDir;
if (opts.compiled) {
  if (!fs.existsSync(path.join(opts.compiled, 'contract', 'index.js'))) {
    fail(`--compiled ${opts.compiled} has no contract/index.js: pass the compiler output directory (the one with contract/, keys/, zkir/)`);
  }
  compiledDir = real(path.resolve(opts.compiled));
}
for (const k of ['proof-server', 'rpc']) {
  if (opts[k] && !/^https?:\/\//.test(opts[k])) fail(`--${k} must be an http(s) URL, got '${opts[k]}'`);
  if (opts[k]) {
    try {
      new URL(opts[k]);
    } catch {
      fail(`--${k} is not a valid URL: '${opts[k]}'`);
    }
  }
}
const withKey = (url) => {
  if (!KEY || url.includes('project_id=')) return url;
  if (!new URL(url).hostname.endsWith('blockfrost.io')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}project_id=${encodeURIComponent(KEY)}`;
};

// ---------- version helpers ----------
// Full version including any prerelease, e.g. "0.16.0" or "0.16.0-rc.0"; for tags like
// "compact-runtime-0.16.0" the version at the end.
const fullVer = (s) => String(s ?? '').match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*$/)?.[1] ?? String(s ?? '').match(/\d+\.\d+\.\d+/)?.[0];
const nums = (v) => String(v).split('-')[0].split('.').map(Number);
// The compiled contract's own rule (compact-runtime dist/version.js, checkRuntimeVersion):
// same major; while major is 0 the same minor; never an older minor; same minor needs a patch at
// least as new. Prerelease suffixes are ignored.
const runtimeAccepts = (expected, actual) => {
  const [e0, e1, e2] = nums(expected);
  const [a0, a1, a2] = nums(actual);
  return !(e0 !== a0 || (a0 === 0 && e1 !== a1) || e1 > a1 || (e1 === a1 && e2 > a2));
};

const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return undefined;
  }
};

async function loadMatrix(src) {
  let raw;
  try {
    if (/^https?:\/\//.test(src)) {
      const res = await fetch(src, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      raw = await res.text();
    } else {
      raw = fs.readFileSync(src, 'utf8');
    }
    const m = JSON.parse(raw);
    if (!Array.isArray(m?.components)) throw new Error('no "components" array');
    return m;
  } catch (e) {
    fail(`could not read the support matrix from ${src}: ${e.message}\n(offline? pass --matrix <file>)`);
  }
}

// ---------- package discovery ----------
const unreadable = new Set();
// Every physical copy of every package reachable from <dir>/node_modules: nested copies,
// workspace and `file:` links (symlinks are followed to their real path), pnpm's .pnpm store and
// Yarn's .store. Each real directory is visited once, so copies aren't double counted and
// symlink cycles end.
function scanNodeModules(root) {
  const found = new Map(); // name -> [{ version, dir }]
  const seen = new Set();
  const readdir = (d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') unreadable.add(d);
      return [];
    }
  };
  const target = (parent, ent) => {
    const p = path.join(parent, ent.name);
    if (!ent.isSymbolicLink()) return ent.isDirectory() ? p : undefined;
    try {
      return isDir(p) ? real(p) : undefined;
    } catch {
      return undefined;
    }
  };
  const walk = (nm, depth) => {
    if (depth > 20) return;
    let key;
    try {
      key = real(nm);
    } catch {
      return;
    }
    if (seen.has(`nm:${key}`)) return;
    seen.add(`nm:${key}`);
    for (const e of readdir(nm)) {
      if (e.name === '.bin' || e.name === '.cache') continue;
      const dir = target(nm, e);
      if (!dir) continue;
      if (e.name === '.pnpm') {
        for (const s of readdir(dir)) {
          const d = target(dir, s);
          if (d) walk(path.join(d, 'node_modules'), depth + 1);
        }
      } else if (e.name === '.store') {
        for (const s of readdir(dir)) {
          const d = target(dir, s);
          if (d) visit(path.join(d, 'package'), depth);
        }
      } else if (e.name.startsWith('@')) {
        for (const s of readdir(dir)) {
          const d = target(dir, s);
          if (d) visit(d, depth);
        }
      } else {
        visit(dir, depth);
      }
    }
  };
  const visit = (dir, depth) => {
    let key;
    try {
      key = real(dir);
    } catch {
      return;
    }
    if (seen.has(`pkg:${key}`)) return;
    seen.add(`pkg:${key}`);
    const pjPath = path.join(key, 'package.json');
    if (fs.existsSync(pjPath)) {
      const pkg = readJson(pjPath);
      if (!pkg) unreadable.add(pjPath);
      else if (pkg.name?.startsWith('@midnight') && pkg.version) {
        if (!found.has(pkg.name)) found.set(pkg.name, []);
        found.get(pkg.name).push({ version: pkg.version, dir: key });
      }
    }
    walk(path.join(key, 'node_modules'), depth + 1);
  };
  walk(path.join(root, 'node_modules'), 0);
  return found;
}

// The copy of `name` that Node would load for code in `fromDir`: walk up from the real path,
// checking each node_modules, and follow the link to the package's real directory. A directory
// that can't be read stops the walk with { unreadable: true }, so it isn't mistaken for "missing".
function resolveFrom(fromDir, name) {
  let d;
  try {
    d = real(fromDir);
  } catch {
    return undefined;
  }
  for (;;) {
    const p = path.join(d, 'node_modules', name);
    try {
      fs.statSync(p);
    } catch (e) {
      if (e.code === 'EACCES' || e.code === 'EPERM') {
        unreadable.add(path.dirname(p));
        return { unreadable: true, dir: p };
      }
    }
    if (isDir(p)) {
      const dir = real(p);
      const pkg = readJson(path.join(dir, 'package.json'));
      if (!pkg) unreadable.add(path.join(dir, 'package.json'));
      return { version: pkg?.version, dir };
    }
    const up = path.dirname(d);
    if (up === d) return undefined;
    d = up;
  }
}

// The on-chain runtime a compact-runtime copy actually loads: whichever onchain-runtime package
// its package.json depends on (v3 for 0.16, v4 for 0.19+), resolved from its own directory.
function onchainOf(runtimeCopy) {
  if (!runtimeCopy || runtimeCopy.unreadable) return undefined;
  const deps = readJson(path.join(runtimeCopy.dir, 'package.json'))?.dependencies ?? {};
  const name = Object.keys(deps).find((n) => /onchain-runtime/.test(n)) ?? ONCHAIN;
  const r = resolveFrom(runtimeCopy.dir, name);
  return r ? { ...r, name } : undefined;
}

function findPnp(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.pnp.cjs')) || fs.existsSync(path.join(d, '.pnp.js'))) return d;
    if (path.dirname(d) === d) return undefined;
  }
}

function run(cmd, cmdArgs) {
  try {
    const out = execFileSync(cmd, cmdArgs, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10_000,
      shell: process.platform === 'win32',
    });
    return { out: out.trim() };
  } catch (e) {
    if (e.code === 'ENOENT') return { missing: true };
    return { error: e.signal === 'SIGTERM' ? 'timed out' : `exit ${e.status ?? e.code}` };
  }
}

async function rpc(url, method) {
  let res;
  try {
    res = await fetch(withKey(url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw Object.assign(new Error(e.message), { unreachable: true });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (!body || typeof body !== 'object') throw new Error('not a JSON-RPC response');
  if (body.error) throw new Error(body.error.message ?? JSON.stringify(body.error));
  return body.result;
}

// ---------- checks ----------
const rows = []; // { component, installed, expected, status, note }
const fixes = [];
const add = (component, installed, expected, status, note = '') =>
  rows.push({ component, installed, expected: expected ?? '', status, note });
const fix = (s) => fixes.push(s);
const rel = (d) => path.relative(projectDir, d) || '.';
const listVersions = (cs) => [...new Set(cs.map((c) => c.version))].join(', ');

async function main() {
  const matrixSrc = opts.matrix ?? MATRIX_URL;
  const matrix = await loadMatrix(matrixSrc);
  // Each network entry has `version` (since midnight-docs f0d3fdc, 2026-10-09; `tag` is often null
  // now). Older copies of the matrix only have `tag`, e.g. `toolchain-0.31.1`.
  const entryFor = (component, network = opts.network) => {
    const c = matrix.components.find((x) => x.component === component);
    return { c, v: c?.versions?.[network] };
  };
  const expectedFor = (component, network = opts.network) => {
    const { v } = entryFor(component, network);
    return fullVer(v?.version) ?? fullVer(v?.tag);
  };
  // These two decide MISMATCH rows. If the matrix no longer has them, stop rather than compare
  // against nothing.
  const expToolchain = expectedFor('Compact toolchain');
  const expRuntime = expectedFor('Compact runtime');
  for (const [name, v] of [['Compact toolchain', expToolchain], ['Compact runtime', expRuntime]]) {
    if (!v) fail(`the support matrix has no '${name}' version for ${opts.network}: its format may have changed. Pass --matrix <file> with a known-good copy, or check the docs page.`);
  }
  // The network's ledger era follows from its runtime: 0.16 is ledger 8 (no network since
  // Preprod's upgrade on 9 November 2026), 0.21 and 0.22 ledger 9 (0.22 on every network at the
  // last check).
  const era = eraOfRuntime(expRuntime);
  if (!era) fail(`the support matrix lists Compact runtime ${expRuntime} for ${opts.network}, which this script can't place on a ledger era (it knows ${Object.entries(RUNTIME_ERA).map(([r, e]) => `${r} = ledger ${e}`).join(', ')}). Check for a newer copy of this script.`);
  const npmFor = (component) => {
    const { c, v } = entryFor(component);
    return v?.npmPackage ?? c?.npmPackage;
  };
  // Networks whose matrix entry is on the other, known era (an entry without a runtime isn't one).
  const otherEraNets = NETWORKS.filter((n) => {
    const e = eraOfRuntime(expectedFor('Compact runtime', n));
    return n !== opts.network && e !== undefined && e !== era;
  });

  // 1. Compact devtools and the default compiler.
  const expDevtools = expectedFor('Compact devtools');
  const dt = run('compact', ['--version']);
  if (dt.missing) {
    add('Compact devtools', 'not found', expDevtools, 'SKIP', '`compact` is not on PATH');
  } else if (dt.error) {
    add('Compact devtools', 'unavailable', expDevtools, 'WARN', `\`compact --version\` ${dt.error}`);
  } else {
    const v = fullVer(dt.out);
    add('Compact devtools', v, expDevtools, !expDevtools ? 'WARN' : v === expDevtools ? 'OK' : 'DIFFERS', expDevtools ? '' : 'not in matrix');
    const tc = run('compact', ['compile', '--version']);
    if (tc.out) {
      // Only the default; a build can still pin another version with `compact compile +X`.
      // The compiled-contract rows are the authoritative check.
      const tv = fullVer(tc.out);
      const ok = tv === expToolchain;
      add('Compact compiler (default)', tv, expToolchain, ok ? 'OK' : 'WARN', ok ? '' : 'default only; your build may pin another');
      if (!ok) fix(`Your default compiler is ${tv}; ${opts.network} needs ${expToolchain}. Build with \`compact compile +${expToolchain} …\` (install it side by side with \`compact update ${expToolchain} --no-set-default\` if missing).`);
    } else {
      add('Compact compiler (default)', 'unavailable', expToolchain, 'WARN', `\`compact compile --version\` ${tc.error ?? 'failed'}`);
    }
  }

  // 2. Installed packages.
  const pnpRoot = findPnp(projectDir);
  const hasNodeModules = isDir(path.join(projectDir, 'node_modules'));
  if (pnpRoot) {
    add('Packages', 'Yarn Plug\'n\'Play', '', 'SKIP', 'package checks need node_modules; use `yarn why`');
    fix(`This project uses Yarn Plug'n'Play (${path.join(pnpRoot, '.pnp.cjs')}), which this script can't read. Check versions with \`yarn why @midnight-ntwrk/compact-runtime\` and \`yarn why @midnight-ntwrk/onchain-runtime-v3\`, or run it on a copy installed with \`nodeLinker: node-modules\`.`);
  } else if (!hasNodeModules) {
    // Every package check needs node_modules; carrying on would print a false "no mismatch".
    fail(`no node_modules in ${projectDir}: pass --project <the DApp directory that has node_modules>`);
  }
  const pkgs = !pnpRoot ? scanNodeModules(projectDir) : new Map();
  const copies = (name) => pkgs.get(name) ?? [];
  const protocolCopies = [...copies(PROTOCOL), ...copies(PROTOCOL_NEW_SCOPE)];
  const checkPackages = !pnpRoot;

  // The copies midnight-js actually loads: the compact-runtime (and the on-chain runtime it
  // brings) reached from each midnight-js-protocol copy and from the compact-js each of those uses.
  const sdkRuntimes = [];
  const sdkSources = protocolCopies.length ? protocolCopies : [...copies(COMPACT_JS), ...copies(COMPACT_JS_NEW_SCOPE)];
  // Only the compact-js a protocol copy declares: a hoisted copy of the other scope's compact-js
  // resolves from anywhere, but that midnight-js never loads it (5.x uses @midnight-ntwrk, 6 @midnightntwrk).
  // Each runtime copy remembers the protocol copies that reach it (`via`).
  const sdkVia = new Map();
  for (const p of sdkSources) {
    const deps = readJson(path.join(p.dir, 'package.json'))?.dependencies ?? {};
    const cjs = [COMPACT_JS, COMPACT_JS_NEW_SCOPE].filter((n) => deps[n]).map((n) => resolveFrom(p.dir, n)?.dir);
    for (const from of [p.dir, ...cjs].filter(Boolean)) {
      const cr = resolveFrom(from, RUNTIME);
      if (!cr || cr.unreadable) continue;
      if (!sdkRuntimes.some((x) => x.dir === cr.dir)) sdkRuntimes.push(cr);
      sdkVia.set(cr.dir, [...(sdkVia.get(cr.dir) ?? []), p]);
    }
  }

  // midnight-js 5 and 6's own ledger 8 runtime: resolved under its alias from each protocol copy, so the
  // real directory is known whatever the linker (pnpm and Yarn store it under another name).
  const sdkL8Runtimes = [];
  for (const p of protocolCopies) {
    const cr = resolveFrom(p.dir, RUNTIME_L8_ALIAS);
    if (cr && !cr.unreadable && !sdkL8Runtimes.some((x) => x.dir === cr.dir)) sdkL8Runtimes.push(cr);
  }
  const l8AliasDirs = new Set(sdkL8Runtimes.map((c) => c.dir));

  // What each installed midnight-js places on a ledger era, from what its midnight-js-protocol
  // declares rather than what got installed: an override can force another runtime copy in, and
  // midnight-js still refuses a runtime its own table lacks. 5.0.x declares compact-runtime 0.21.0
  // and 6.0.0 declares 0.22.0, each for ledger 9; both declare compact-runtime-ledger8 (0.16) for
  // ledger 8. 4.1.1 declares 0.16.0 only.
  const sdkPlaces = protocolCopies.map((p) => {
    const deps = readJson(path.join(p.dir, 'package.json'))?.dependencies ?? {};
    const pin = fullVer(deps[RUNTIME]);
    const places = {};
    if (pin) places[minorOf(pin)] = eraOfRuntime(pin) ?? (nums(pin)[1] >= 19 ? 9 : 8);
    if (deps[RUNTIME_L8_ALIAS]) places['0.16'] = 8;
    return { copy: p, pin, places };
  });
  const expMjs = expectedFor('Midnight.js');
  const mjsLabel = (s) => `midnight-js ${s.copy.version}`;
  // The previous ledger 9 set: every installed midnight-js declares the same ledger 9 runtime, but
  // not the matrix's (midnight-js 5 with 0.21 since the matrix moved to 6 and 0.22). Its
  // parts still run together on a ledger 9 network, so agreeing parts are a WARN, not a MISMATCH.
  const prevPin = era === 9 && sdkPlaces.length && sdkPlaces.every((s) => s.pin && eraOfRuntime(s.pin) === 9 && minorOf(s.pin) !== minorOf(expRuntime) && minorOf(s.pin) === minorOf(sdkPlaces[0].pin)) ? sdkPlaces[0].pin : undefined;
  const inPrevSet = (v) => Boolean(prevPin && v && runtimeAccepts(prevPin, v));
  // While a matrix lags a release, the agreeing set can be newer than the matrix's instead.
  const newerSet = Boolean(prevPin) && nums(prevPin)[1] > nums(expRuntime)[1];
  const setLabel = newerSet ? 'a newer ledger 9 set than the matrix' : 'the previous ledger 9 set';
  // Rows mark the set; the fix line is written once, after the contract rows (prevSetFix).
  const prevSet = { seen: false, wants: undefined };
  const sayPrevSet = (wants) => {
    prevSet.seen = true;
    if (wants) prevSet.wants = wants;
  };
  const prevSetFix = () => {
    if (!prevSet.seen) return;
    const what = `${[...new Set(sdkPlaces.map(mjsLabel))].join(', ')} with ${RUNTIME} ${prevPin}${prevSet.wants ? `, and a contract built for ${prevSet.wants}` : ''}`;
    const listed = `Compact ${expToolchain}, ${RUNTIME} ${expRuntime} and Midnight.js ${expMjs ?? '(none)'}${npmFor('Midnight.js') ? ` (${npmFor('Midnight.js').split('/')[0]})` : ''}`;
    fix(newerSet
      ? `This project has a newer ledger 9 set than the matrix: ${what}. The matrix still lists ${listed}, and hasn't tested this set yet. Keep the set together, and run this check again when the matrix moves.`
      : `This project has the previous ledger 9 set: ${what}. That set still runs on ${opts.network} when every part is from it, but the matrix now lists ${listed}. Move them together, not one at a time (runbook Remediation 1 and 2): a recompile can change a circuit's verifier key, so a contract already deployed needs its changed keys replaced.`);
  };

  // The copies the contract loads (Node resolves from the importing file's directory).
  const contractFrom = compiledDir ? path.join(compiledDir, 'contract') : undefined;
  const contractRuntime = contractFrom ? resolveFrom(contractFrom, RUNTIME) : undefined;

  if (checkPackages) {
    // compact-runtime: what's loaded decides. A wrong version that midnight-js, the project root
    // or the contract loads is a MISMATCH; other copies are only listed.
    const rootRuntime = resolveFrom(projectDir, RUNTIME);
    const loaded = [];
    for (const c of [rootRuntime, contractRuntime, ...sdkRuntimes]) {
      if (c && !c.unreadable && !loaded.some((x) => x.dir === c.dir)) loaded.push(c);
    }
    // Copies found by the scan plus any loaded copy outside it (e.g. a contract package that
    // isn't linked into node_modules).
    const all = [...copies(RUNTIME)];
    for (const c of loaded) if (!all.some((x) => x.dir === c.dir)) all.push(c);
    const loadedDirs = new Set(loaded.map((c) => c.dir));
    // On a ledger 9 network with midnight-js 5, a ledger 8 contract loading its own 0.16 copy is the
    // pre-fork call setup (runbook Remediation 6); the compiled-contract rows report it.
    const preForkCopy = (c) => era === 9 && c === contractRuntime && eraOfRuntime(c.version) === 8 && sdkL8Runtimes.length > 0;
    // On a ledger 8 network, midnight-js 5 (not the matrix's 4.1.1, but it serves both ledgers) loads
    // its own 0.21 for ledger 9 contracts and uses its ledger 8 copy for this network's contracts.
    // Its 0.21 copy is expected there; the contract's own copy is what has to match.
    const sdkOwnL9 = (c) => era === 8 && sdkL8Runtimes.length > 0 && c !== contractRuntime && eraOfRuntime(c.version) === 9 && sdkRuntimes.some((x) => x.dir === c.dir);
    const badLoaded = loaded.filter((c) => c.version && !runtimeAccepts(expRuntime, c.version) && !preForkCopy(c) && !sdkOwnL9(c) && !inPrevSet(c.version));
    const prevLoaded = loaded.filter((c) => c.version && !runtimeAccepts(expRuntime, c.version) && inPrevSet(c.version));
    // A wrong copy midnight-js itself loads while the protocol that loads it declares another
    // version: an override or resolution forced it.
    const pinOf = (p) => sdkPlaces.find((s) => s.copy.dir === p.dir)?.pin;
    const forced = badLoaded.filter((c) => (sdkVia.get(c.dir) ?? []).some((p) => pinOf(p) && !runtimeAccepts(pinOf(p), c.version)));
    const forcedBy = [...new Set(forced.flatMap((c) => sdkVia.get(c.dir) ?? []).filter((p) => pinOf(p)).map((p) => `midnight-js ${p.version} declares ${pinOf(p)}`))];
    const unforced = badLoaded.filter((c) => !forced.includes(c));
    const sdkL9Copies = loaded.filter(sdkOwnL9);
    // midnight-js 5's own ledger 8 copy, installed under an alias: expected, not a stray.
    const isL8Alias = (c) => l8AliasDirs.has(c.dir);
    const aliasCopies = all.filter((c) => !loadedDirs.has(c.dir) && isL8Alias(c));
    const others = all.filter((c) => !loadedDirs.has(c.dir) && !isL8Alias(c));
    const shown = all.length > 1 ? `${all.length} copies: ${listVersions(all)}` : all[0]?.version;
    if (all.length === 0) {
      add('Compact runtime', 'not installed', expRuntime, 'SKIP');
    } else if (badLoaded.length) {
      add('Compact runtime', shown, expRuntime, 'MISMATCH', forced.length ? 'midnight-js loads a forced copy' : 'a loaded copy is the wrong version');
      if (forced.length) fix(`midnight-js loads ${RUNTIME} ${listVersions(forced)} (${forced.map((c) => rel(c.dir)).join('; ')}), but ${forcedBy.join(', ')}: an \`overrides\` (yarn: \`resolutions\`) entry or a lockfile pin forced it. Remove it, and keep ${RUNTIME} and midnight-js on one set from the matrix (${RUNTIME} ${expRuntime}, Midnight.js ${expMjs ?? '(none)'}).`);
      // A wrong copy that is some midnight-js's own declared pin: only moving that midnight-js helps.
      const owned = unforced.filter((c) => (sdkVia.get(c.dir) ?? []).some((p) => pinOf(p) && runtimeAccepts(pinOf(p), c.version)));
      const ownedBy = [...new Set(owned.flatMap((c) => sdkVia.get(c.dir) ?? []).map((p) => `midnight-js ${p.version} (${rel(p.dir)})`))];
      if (owned.length) fix(`${RUNTIME} ${listVersions(owned)} is the copy ${ownedBy.join(', ')} declares and loads; ${opts.network} needs ${expRuntime}. Pinning the runtime won't move it: install every midnight-js package at ${expMjs ?? 'the matrix version'}${npmFor('Midnight.js') ? ` from ${npmFor('Midnight.js').split('/')[0]}` : ''}, including any a dependency brings (\`npm ls\` shows which).`);
      const rest = unforced.filter((c) => !owned.includes(c));
      if (rest.length) fix(`${RUNTIME} ${listVersions(rest)} is loaded (${rest.map((c) => rel(c.dir)).join('; ')}); ${opts.network} needs ${expRuntime}. A contract compiled for one runtime fails on another with "Version mismatch: compiled code expects X, runtime is Y". Pin ${RUNTIME}@${expRuntime} exactly (an unpinned install takes npm's latest), reinstall, and check with \`npm ls ${RUNTIME}\` (or \`pnpm why\` / \`yarn why\`).`);
    } else if (others.some((c) => !runtimeAccepts(expRuntime, c.version))) {
      add('Compact runtime', shown, expRuntime, 'WARN', 'an unused copy is another version');
      fix(`Other ${RUNTIME} copies are installed but not loaded by the contract or midnight-js: ${others.map((c) => `${c.version} at ${rel(c.dir)}`).join('; ')}. Harmless today; remove them if nothing needs them.`);
    } else if (prevLoaded.length) {
      add('Compact runtime', shown, expRuntime, 'WARN', `${listVersions(prevLoaded)}: ${setLabel}`);
      sayPrevSet();
    } else if (sdkL9Copies.length) {
      add('Compact runtime', shown, expRuntime, 'WARN', `${listVersions(sdkL9Copies)} is midnight-js's own, for ledger 9 contracts`);
      fix(`midnight-js ${listVersions(protocolCopies)} loads ${RUNTIME} ${listVersions(sdkL9Copies)} (${sdkL9Copies.map((c) => rel(c.dir)).join('; ')}) for ledger 9 contracts, and its ledger 8 copy for ${opts.network}'s. That's expected for a DApp that serves both ledgers, but the matrix tests midnight-js 4.1.1 on ${opts.network}. The contract rows below check the copy this contract loads.`);
    } else {
      add('Compact runtime', shown, expRuntime, 'OK', all.length > 1 ? (aliasCopies.length ? `${listVersions(aliasCopies)} is midnight-js's ledger 8 copy` : 'all copies acceptable') : '');
    }

    // On-chain runtime: the package the matrix names for this network (v3 on ledger 8, v4 on
    // ledger 9). A standard install of the ledger 8 set already has two v3 copies (midnight-js
    // pins 3.0.0, compact-runtime accepts ^3.0.0); that works. midnight-js 5 also brings a v3 copy
    // for ledger 8 contracts. What has to match is checked below, with --compiled.
    const expOnchain = expectedFor('On-chain runtime');
    const v3 = copies(ONCHAIN);
    const v4 = [ONCHAIN_V4, ONCHAIN_V4_OLD_SCOPE].flatMap((n) => copies(n).map((c) => ({ ...c, name: n })));
    const [mainOc, mainLabel, otherOc, otherLabel] = era === 9 ? [v4, 'v4', v3, 'v3'] : [v3, 'v3', v4, 'v4'];
    if (mainOc.length === 0) {
      add(`On-chain runtime (${mainLabel})`, 'not installed', expOnchain, 'SKIP', npmFor('On-chain runtime') ?? '');
    } else {
      add(`On-chain runtime (${mainLabel})`, mainOc.length > 1 ? `${mainOc.length} copies: ${listVersions(mainOc)}` : mainOc[0].version, expOnchain, !expOnchain ? 'WARN' : mainOc.every((c) => c.version === expOnchain) ? 'OK' : 'DIFFERS', !expOnchain ? 'not in matrix' : mainOc.length > 1 && era === 8 ? 'two copies are usual' : '');
    }
    if (otherOc.length) {
      if (era === 9) {
        add('On-chain runtime (v3)', listVersions(otherOc), 'ledger 8 only', 'INFO', 'midnight-js 5 and 6 carry it for ledger 8 contracts');
      } else {
        add('On-chain runtime (v4)', listVersions(otherOc), `not on ${opts.network}`, 'WARN', 'ledger 9 (compact-runtime 0.19+)');
        fix(`${[...new Set(otherOc.map((c) => c.name))].join(' and ')} ${listVersions(otherOc)} is installed (${otherOc.map((c) => rel(c.dir)).join('; ')}). It comes with compact-runtime 0.19 and later (compilers 0.34+) and runs on ledger 9 networks${otherEraNets.length ? ` (${otherEraNets.join(', ')})` : ''}; ${opts.network} runs ledger 8. midnight-js 5 and 6 bring it too, which is fine; otherwise recompile with \`compact compile +${expToolchain} …\` and pin ${RUNTIME}@${expRuntime}.`);
      }
    }

    // Other matrix components: a different version is reported, not counted as a mismatch.
    for (const [component, names, note] of [
      ['Compact JS', [COMPACT_JS, COMPACT_JS_NEW_SCOPE]],
      ['Platform JS', ['@midnight-ntwrk/platform-js', '@midnightntwrk/platform-js']],
      ['Midnight.js', ['@midnight-ntwrk/midnight-js-contracts', PROTOCOL, '@midnightntwrk/midnight-js-contracts', PROTOCOL_NEW_SCOPE]],
      ['testkit-js', ['@midnight-ntwrk/testkit-js', '@midnightntwrk/testkit-js']],
      ['DApp Connector API', ['@midnight-ntwrk/dapp-connector-api', '@midnightntwrk/dapp-connector-api']],
      ['Wallet SDK', ['@midnight-ntwrk/wallet-sdk', '@midnightntwrk/wallet-sdk']],
    ]) {
      const exp = expectedFor(component);
      const cs = names.flatMap((n) => copies(n));
      if (cs.length === 0) {
        add(component, 'not installed', exp, 'SKIP');
        continue;
      }
      const vs = listVersions(cs);
      // "copies" only when one package is installed more than once.
      const dup = names.some((n) => copies(n).length > 1);
      const shownV = dup ? `${cs.length} copies: ${vs}` : vs;
      if (!exp) add(component, shownV, '', 'WARN', 'not in matrix');
      else if (cs.every((c) => c.version === exp)) add(component, shownV, exp, 'OK', note ?? '');
      // The previous set's own Midnight.js: a WARN with the rest of it (see the Compact runtime row).
      else if (component === 'Midnight.js' && prevPin) {
        add(component, shownV, exp, 'WARN', setLabel);
        sayPrevSet();
      } else add(component, shownV, exp, 'DIFFERS', note ?? '');
    }

    // testkit-js 4.1.1 pins wallet-sdk 1.1.0 while the matrix says 1.2.0: expected, say so.
    const tk = copies('@midnight-ntwrk/testkit-js');
    if (era === 8 && tk.some((c) => c.version === '4.1.1') && copies('@midnight-ntwrk/wallet-sdk').some((c) => c.version === '1.1.0')) {
      add('Wallet SDK via testkit-js', '1.1.0', expectedFor('Wallet SDK'), 'INFO', 'testkit-js 4.1.1 pins wallet-sdk 1.1.0');
    }

    // midnight-js packages should all be one release.
    const mjsVersions = [...new Set([...pkgs.entries()].filter(([n]) => /^@midnight-?ntwrk\/midnight-js/.test(n)).flatMap(([, cs]) => cs.map((c) => c.version)))];
    if (mjsVersions.length > 1) {
      add('midnight-js-* packages', mjsVersions.join(', '), 'one version', 'WARN', 'mixed releases');
      fix(`midnight-js packages are on mixed versions (${mjsVersions.join(', ')}). Install every midnight-js-* package at the same version, from one scope${npmFor('Midnight.js') ? ` (the matrix names ${npmFor('Midnight.js')})` : ''}.`);
    }

    // Wallet SDK: two scopes publish parallel packages.
    if (copies('@midnight-ntwrk/wallet-sdk').length && copies('@midnightntwrk/wallet-sdk').length) {
      add('Wallet SDK scopes', 'both installed', 'one scope', 'WARN', '@midnight-ntwrk and @midnightntwrk');
      fix('Both @midnight-ntwrk/wallet-sdk and @midnightntwrk/wallet-sdk are installed. Use one scope for every wallet-sdk-* package.');
    }

    // Wallet SDK: facade 4.1.0 needs utilities >= 1.2.1 ("does not provide an export named 'Clock'").
    for (const scope of ['@midnight-ntwrk', '@midnightntwrk']) {
      for (const f of copies(`${scope}/wallet-sdk-facade`)) {
        if (f.version !== '4.1.0') continue;
        const u = resolveFrom(f.dir, `${scope}/wallet-sdk-utilities`);
        if (u?.version === '1.2.0') {
          add('wallet-sdk-utilities', u.version, '>= 1.2.1', 'MISMATCH', 'facade 4.1.0 imports Clock');
          fix(`${scope}/wallet-sdk-facade 4.1.0 (${rel(f.dir)}) loads ${scope}/wallet-sdk-utilities 1.2.0, which has no Clock export ("does not provide an export named 'Clock'"). Update utilities to 1.2.1 or later; remove any lockfile pin or override holding it at 1.2.0.`);
        }
      }
    }

    // Ledger: not in the matrix (it ships with the node). Copies are reported, both scopes.
    for (const [label, names] of [
      ['Ledger (ledger-v8)', ['@midnight-ntwrk/ledger-v8', '@midnightntwrk/ledger-v8']],
      ['Ledger (ledger-v9)', ['@midnight-ntwrk/ledger-v9', '@midnightntwrk/ledger-v9']],
    ]) {
      const lc = names.flatMap((n) => copies(n));
      if (!lc.length) continue;
      const multi = new Set(lc.map((c) => c.version)).size > 1;
      add(label, lc.length > 1 ? `${lc.length} copies: ${listVersions(lc)}` : lc[0].version, 'not in matrix', multi ? 'WARN' : 'INFO', multi ? 'more than one version' : '');
    }
  }

  // 3. Compiled contract.
  let zkirV3Circuits = 0; // read again by the proof server check
  if (compiledDir) {
    let src = '';
    try {
      src = fs.readFileSync(path.join(compiledDir, 'contract', 'index.js'), 'utf8');
    } catch (e) {
      add('Compiled contract', 'unreadable', '', 'WARN', e.code ?? e.message);
    }
    const wants = src.match(/checkRuntimeVersion\(\s*(['"`])([^'"`]+)\1\s*\)/)?.[2];
    if (src && !wants) add('Compiled contract wants runtime', 'no runtime pin found', expRuntime, 'WARN', 'unexpected compiler output');
    if (wants) {
      const supported = runtimeAccepts(wants, expRuntime);
      const wantsEra = eraOfRuntime(wants);
      // A ledger 8 build on a ledger 9 network: midnight-js 5 refuses to deploy it, but calls to a
      // contract deployed before the fork still use it, so it can't be called broken outright.
      const preFork = !supported && era === 9 && wantsEra === 8;
      // A build from the previous ledger 9 set, with the midnight-js that places it: still runs.
      const prevBuild = !supported && Boolean(prevPin) && minorOf(wants) === minorOf(prevPin) && runtimeAccepts(wants, prevPin);
      add('Compiled contract wants runtime', wants, expRuntime, supported ? 'OK' : preFork || prevBuild ? 'WARN' : 'MISMATCH', supported ? '' : preFork ? 'ledger 8 build: calls to pre-fork contracts only' : prevBuild ? setLabel : 'built by an unsupported compiler');
      if (prevBuild) sayPrevSet(wants);
      else if (!supported) {
        const why = wantsEra === era
          ? `Same ledger, different release: the network's runtime ${expRuntime} doesn't accept a contract built for ${wants} ("Version mismatch: compiled code expects ${wants}, runtime is ${expRuntime}").`
          : !wantsEra
          ? `midnight-js 5 and 6 place runtime ${wants} on no ledger era and refuse it before proving (EraMismatchError, reason 'unknown-artifact-runtime-version'); midnight-js 4.1.1 fails with "Failed to configure constructor context with coin public key".`
          : wantsEra === 8
            ? `That is a ledger 8 build, and ${opts.network} runs ledger 9: midnight-js 5 and 6 refuse to deploy it (EraMismatchError, reason 'ledger8-deploy-on-ledger9-network') or run a maintenance update with it. A contract deployed before the ledger 9 fork can still be called with the build it was deployed with.`
            : `That is a ledger 9 build, and ${opts.network} runs ledger 8: midnight-js 5 and 6 refuse it (EraMismatchError, reason 'ledger9-artifact-on-ledger8-network'), and midnight-js 4.1.1 fails with "Failed to configure constructor context with coin public key".`;
        fix(`The contract in ${rel(compiledDir)} was compiled for runtime ${wants}, but ${opts.network}'s stack uses ${expRuntime}. ${why} ${preFork ? `If this build is only for calling a contract deployed before the fork, keep it, and see the runbook's Remediation 6. ` : ''}${wantsEra === era ? '' : `Installing runtime ${wants} won't help. `}For a new deploy, recompile with \`compact compile +${expToolchain} …\` and keep ${RUNTIME} at ${expRuntime}.`);
      }
      // What the installed midnight-js does with the build: it reads the runtime from
      // compiler/contract-info.json and refuses one its own table places on no ledger era.
      if (sdkPlaces.length) {
        const refusing = sdkPlaces.filter((s) => !s.places[minorOf(wants)]);
        if (!refusing.length) {
          const placed = sdkPlaces[0].places[minorOf(wants)];
          add('midnight-js places the build', `ledger ${placed}`, `ledger ${era}`, placed === era ? 'OK' : 'INFO', placed === era ? '' : 'see the compiled-contract row');
        } else {
          const r = refusing[0];
          const v5 = nums(r.copy.version)[0] >= 5;
          add('midnight-js places the build', 'no era', `ledger ${era}`, 'MISMATCH', `${mjsLabel(r)} knows runtime ${Object.keys(r.places).join(', ')}`);
          fix(`${mjsLabel(r)} (${rel(r.copy.dir)}) places runtime ${wants} on no ledger era: it knows ${Object.keys(r.places).join(' and ')}. ${v5 ? `It refuses the build before proving, with EraMismatchError, reason 'unknown-artifact-runtime-version'.` : 'It fails with "Failed to configure constructor context with coin public key".'} ${supported ? `The build is the matrix's: install every midnight-js package at ${expMjs ?? 'the matrix version'}${npmFor('Midnight.js') ? ` from ${npmFor('Midnight.js').split('/')[0]}` : ''}, with ${RUNTIME} ${expRuntime}.` : `Rebuild with \`compact compile +${expToolchain} …\` and use the matrix set (Midnight.js ${expMjs ?? '(none)'}, ${RUNTIME} ${expRuntime}), or keep this build with the midnight-js release it was made for.`}`);
        }
      }
    }
    if (!pnpRoot) {
      if (!contractRuntime) {
        add('Runtime the contract loads', 'none found', wants ?? expRuntime, 'MISMATCH', 'contract cannot load');
        fix(`No ${RUNTIME} is reachable from ${compiledDir}. Install ${RUNTIME}@${expRuntime} in the package that imports the contract.`);
      } else if (contractRuntime.unreadable) {
        add('Runtime the contract loads', 'could not read', wants ?? expRuntime, 'WARN', rel(path.dirname(contractRuntime.dir)));
      } else if (!contractRuntime.version) {
        add('Runtime the contract loads', 'unreadable', wants ?? expRuntime, 'WARN', rel(contractRuntime.dir));
      } else if (wants) {
        const ok = runtimeAccepts(wants, contractRuntime.version);
        add('Runtime the contract loads', contractRuntime.version, wants, ok ? 'OK' : 'MISMATCH');
        if (!ok) fix(`The contract loads ${RUNTIME} ${contractRuntime.version} (${rel(contractRuntime.dir)}) but was compiled for ${wants}: "Version mismatch: compiled code expects ${wants}, runtime is ${contractRuntime.version}".`);
      }
      // The on-chain runtime owns the classes checked with instanceof. The contract (through its
      // compact-runtime) and midnight-js (through compact-js's compact-runtime) must reach the same
      // physical copy, or deploys fail with "expected instance of ContractMaintenanceAuthority".
      if (contractRuntime && !contractRuntime.unreadable) {
        const cOn = onchainOf(contractRuntime);
        // A ledger 8 contract under midnight-js 5 or 6 goes through its ledger 8 runtime, so that's the
        // copy it has to share the on-chain runtime with.
        const viaL8 = eraOfRuntime(contractRuntime.version) === 8 && sdkL8Runtimes.length > 0;
        const sdkOn = (viaL8 ? sdkL8Runtimes : sdkRuntimes).map(onchainOf).filter(Boolean);
        if (!sdkRuntimes.length) {
          add('Contract and midnight-js share the on-chain runtime', 'midnight-js not found', 'yes', 'SKIP');
        } else if (!sdkOn.length) {
          add('Contract and midnight-js share the on-chain runtime', 'on-chain runtime not found', 'yes', 'SKIP');
        } else if (cOn && sdkOn.every((o) => o.dir === cOn.dir)) {
          add('Contract and midnight-js share the on-chain runtime', 'yes', 'yes', 'OK');
        } else {
          const other = sdkOn.find((o) => o.dir !== cOn?.dir);
          const desc = (o) => (o ? `${o.name.split('/')[1]} ${o.version} at ${rel(o.dir)}` : '(none)');
          add('Contract and midnight-js share the on-chain runtime', 'no', 'yes', 'MISMATCH', `${cOn ? `${cOn.name.split('/')[1]} ${cOn.version}` : 'none'} vs ${other.name.split('/')[1]} ${other.version}`);
          if (cOn && cOn.name !== other.name) {
            fix(era === 9
              ? `The contract's runtime loads ${desc(cOn)}, midnight-js loads ${desc(other)}: different on-chain runtimes. ${opts.network} runs onchain-runtime-v4: a contract on v3 was built for ledger 8, and midnight-js on v3 is 4.1.1, which needs upgrading to ${expMjs ?? 'the matrix version'}. See the Compact runtime, Midnight.js and compiled-contract rows.`
              : `The contract's runtime loads ${desc(cOn)}, midnight-js loads ${desc(other)}: different on-chain runtimes. A compact-runtime 0.19+ copy brings onchain-runtime-v4, which ${opts.network} doesn't run: an unpinned runtime install, or a contract compiled by 0.34+. See the Compact runtime and compiled-contract rows.`);
          } else if (viaL8) {
            fix(`The ledger 8 contract reaches the on-chain runtime at ${desc(cOn)}, midnight-js's ledger 8 runtime at ${desc(other)}. They have to be one copy. midnight-js's v5.0.0 migration guide ("Dependencies of a ledger 8 contract") has the layout its own tests use: the contract in a workspace package that depends on ${RUNTIME}@0.16.0, with @midnight-ntwrk/onchain-runtime-v3 pinned to 3.1.2 so both resolve the same copy. A contract package with its own node_modules gets its own copy.`);
          } else {
            fix(`The contract reaches the on-chain runtime at ${desc(cOn)}, midnight-js at ${desc(other)}. Deploys fail with "expected instance of ContractMaintenanceAuthority" even when both are the same version. Install ${RUNTIME}@${expRuntime} once where both resolve it (usually the workspace root), not inside the contract package, then reinstall.`);
          }
        }
      }
    }
    // ZKIR v3 is rejected by proof servers 8.1.0 and 8.1.3: "bad input" on /check and /prove.
    // Compilers before 0.36 write v3 only with --feature-zkir-v3; 0.36 always writes it.
    const zkirDir = path.join(compiledDir, 'zkir');
    let bz = [];
    let zkirReadable = true;
    try {
      bz = isDir(zkirDir) ? fs.readdirSync(zkirDir).filter((f) => f.endsWith('.bzkir')) : [];
    } catch {
      zkirReadable = false;
      unreadable.add(zkirDir);
    }
    const expZkir = era === 9 ? 'v3' : 'v2';
    if (zkirReadable && !bz.length) add('ZKIR format', 'no .bzkir', expZkir, 'SKIP', 'built with --skip-zk?');
    let v3 = 0;
    let v3Plain = 0;
    let unread = 0;
    for (const f of bz) {
      try {
        const fd = fs.openSync(path.join(zkirDir, f), 'r');
        const head = Buffer.alloc(40);
        const n = fs.readSync(fd, head, 0, 40, 0);
        fs.closeSync(fd);
        const text = head.subarray(0, n).toString('latin1');
        if (text.includes('ir-source[v3')) v3++;
        // 0.31.1 with --feature-zkir-v3 writes [v3]; 0.34 and later write [v3-generic].
        if (text.includes('ir-source[v3]')) v3Plain++;
      } catch {
        unread++;
      }
    }
    zkirV3Circuits = v3;
    if (era === 9) {
      // Ledger 9: compiler 0.36 writes v3 only. v2 means an older compiler, which the runtime rows
      // above already report.
      if (v3Plain) {
        add('ZKIR format', `v3 from 0.31.1 (${v3Plain} circuits)`, 'v3', 'MISMATCH', 'ir-source[v3]: 0.31.1 with --feature-zkir-v3');
        fix(`The circuits are ir-source[v3], which compiler 0.31.1 writes with --feature-zkir-v3. Proof server ${expectedFor('Proof server') ?? '9'} rejects them (Unsupported ZKIR tag). Recompile with \`compact compile +${expToolchain} …\`, or, for a build that only calls a pre-fork contract, with 0.31.1 and without --feature-zkir-v3.`);
      } else if (v3 && v3 === bz.length - unread) add('ZKIR format', `v3 (${v3} circuits)`, 'v3', 'OK');
      else if (bz.length > unread) add('ZKIR format', v3 ? `mixed (${v3} of ${bz.length - unread} v3)` : 'v2', 'v3', 'DIFFERS', 'built by a compiler before 0.36');
    } else if (v3) {
      const ps = expectedFor('Proof server');
      add('ZKIR format', `v3 (${v3} circuits)`, 'v2', 'MISMATCH', 'compiler 0.36+, or --feature-zkir-v3');
      fix(`The circuits were compiled to ZKIR v3: compiler 0.36 and later always write it, older ones with --feature-zkir-v3. Proof server ${ps ?? '8.1.x'} rejects them: midnight-js gets HTTP 400 "bad input" from /check. Recompile with \`compact compile +${expToolchain} …\` and without --feature-zkir-v3.`);
    } else if (bz.length > unread) {
      add('ZKIR format', 'v2', 'v2', 'OK');
    }
    if (unread) add('ZKIR format', `${unread} unreadable .bzkir`, '', 'WARN', rel(zkirDir));
  }

  prevSetFix();

  // 4. Proof server.
  const expProof = expectedFor('Proof server');
  if (opts['proof-server']) {
    const base = opts['proof-server'].replace(/\/+$/, '');
    let res;
    try {
      res = await fetch(`${base}/version`, { signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      add('Proof server', 'unreachable', expProof, 'WARN', e.message);
    }
    if (res && !res.ok) {
      add('Proof server', 'error', expProof, 'WARN', `HTTP ${res.status}`);
    } else if (res) {
      const v = fullVer(await res.text().catch(() => ''));
      if (!v) {
        add('Proof server', 'no version', expProof, 'WARN', 'answered without a version (wrong URL or port?)');
      } else {
        // Proof servers before 9.0.0 can't read ZKIR v3: /k answers "Unsupported ZKIR version" and
        // midnight-js gets HTTP 400 "bad input" from /check.
        const cantReadV3 = zkirV3Circuits > 0 && nums(v)[0] < 9;
        add('Proof server', v, expProof, cantReadV3 ? 'MISMATCH' : !expProof ? 'WARN' : v === expProof ? 'OK' : 'DIFFERS', cantReadV3 ? "can't read the ZKIR v3 circuits" : expProof ? '' : 'not in matrix');
        if (cantReadV3) fix(`The proof server is ${v}, and the circuits in ${rel(compiledDir)} are ZKIR v3, which proof servers before 9.0.0 reject (/k answers "Unsupported ZKIR version"; midnight-js gets HTTP 400 "bad input" from /check). Run midnightntwrk/proof-server:${expProof && nums(expProof)[0] >= 9 ? expProof : '9.0.0'}.`);
        else if (expProof && v !== expProof) fix(`The proof server is ${v}; ${opts.network} is tested with ${expProof}. Run midnightntwrk/proof-server:${expProof}.`);
      }
    }
  } else {
    add('Proof server', 'not checked', expProof, 'SKIP', 'pass --proof-server');
  }

  // 5. Node: report what it runs. A version label alone doesn't identify a build, so print the
  // build commit and ledger version.
  if (opts.rpc) {
    try {
      const nodeLedger = nodeLedgerVersion(await rpc(opts.rpc, 'midnight_ledgerVersion'));
      if (!nodeLedger) throw new Error('no ledger version in the RPC response');
      const build = await rpc(opts.rpc, 'system_version');
      add('Node build', build, '', 'INFO');
      const [nma, nmi] = nums(nodeLedger);
      if (nma === era) {
        add('Node ledger', nodeLedger, `ledger ${era}`, 'OK');
      } else {
        add('Node ledger', nodeLedger, `ledger ${era}`, 'WARN', `the matrix's ${opts.network} set is for ledger ${era}`);
        fix(`The node at --rpc runs ledger ${nodeLedger}, but the matrix's ${opts.network} set is a ledger ${era} stack. Check that --rpc is a ${opts.network} node and --network is the network you deploy to.`);
      }
      const differing = nma !== 8 ? [] : [...new Set(['@midnight-ntwrk/ledger-v8', '@midnightntwrk/ledger-v8'].flatMap((n) => copies(n)).map((c) => c.version))].filter((v) => {
        const [ma, mi] = nums(v);
        return ma !== nma || mi !== nmi;
      });
      if (differing.length) {
        add('Ledger vs node', `${differing.join(', ')} vs ${nodeLedger}`, 'same minor', 'WARN', 'different minor version');
        fix(`ledger-v8 ${differing.join(', ')} and the node's ledger ${nodeLedger} differ in minor version. Use the midnight-js release the matrix lists for ${opts.network}; it brings a compatible ledger.`);
      }
    } catch (e) {
      add('Node', e.unreachable ? 'unreachable' : 'bad response', '', 'WARN', e.message);
    }
  } else {
    add('Node', 'not checked', '', 'SKIP', 'pass --rpc');
  }

  if (unreadable.size) {
    add('Unreadable paths', String(unreadable.size), '', 'WARN', 'results may be incomplete');
    fix(`Could not read: ${[...unreadable].slice(0, 5).join('; ')}${unreadable.size > 5 ? ' …' : ''}. Check permissions; copies in those places weren't checked.`);
  }

  // ---------- report ----------
  const cols = ['component', 'installed', 'expected', 'status'];
  const width = Object.fromEntries(cols.map((k) => [k, Math.min(Math.max(k.length, ...rows.map((r) => String(r[k]).length)), k === 'installed' ? 44 : 60)]));
  const cell = (s, n) => {
    const t = String(s ?? '');
    return t.length > n ? `${t.slice(0, n - 1)}…` : t.padEnd(n);
  };
  const out = (s) => console.log(redact(s));
  out(`check-versions: network ${opts.network}, project ${projectDir}`);
  out(`matrix: ${matrixSrc === MATRIX_URL ? 'midnight-docs main' : matrixSrc}\n`);
  out(`${cell('component', width.component)}  ${cell('installed', width.installed)}  ${cell('matrix', width.expected)}  ${cell('status', width.status)}  note`);
  for (const r of rows) out(`${cell(r.component, width.component)}  ${cell(r.installed, width.installed)}  ${cell(r.expected, width.expected)}  ${cell(r.status, width.status)}  ${r.note}`);
  const mismatches = rows.filter((r) => r.status === 'MISMATCH').length;
  if (fixes.length) {
    out('\nWhat to do:');
    for (const f of fixes) out(`  - ${f}`);
  }
  out(
    mismatches
      ? `\nRESULT: ${mismatches} mismatch(es). See the runbook for the matching error text.`
      : '\nRESULT: no mismatch found. DIFFERS and WARN rows are worth a look but were not shown to break.',
  );
  return mismatches;
}

try {
  const mismatches = await main();
  process.exit(mismatches ? 2 : 0);
} catch (e) {
  fail(`check-versions failed: ${e?.message ?? e}`);
}
