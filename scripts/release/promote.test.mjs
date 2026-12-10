import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const promote = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'promote.sh');
const LOCK = 'refs/tags/adena-wallet/mcp-promote-lock';
const PACKAGES = ['@adena-wallet/mcp-darwin-arm64', '@adena-wallet/mcp'];

// A fake npm keeping the registry in a JSON file. NPM_FAIL_VIEW makes reads
// fail; NPM_HIDE_FILE holds a count of reads answered E404 first, as npm does
// for a version published moments ago; NPM_HOLD_FILE makes the first dist-tag
// write wait until it is removed.
const FAKE_NPM = `#!/usr/bin/env node
const fs = require('node:fs');
const state = () => JSON.parse(fs.readFileSync(process.env.NPM_STATE, 'utf8'));
const save = (s) => fs.writeFileSync(process.env.NPM_STATE, JSON.stringify(s));
const [cmd, ...args] = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith('--'));
if (cmd === 'view') {
  if (process.env.NPM_FAIL_VIEW) { console.error('E500 registry unavailable'); process.exit(1); }
  const hide = process.env.NPM_HIDE_FILE;
  if (hide && fs.existsSync(hide)) {
    const left = Number(fs.readFileSync(hide, 'utf8'));
    if (left > 0) { fs.writeFileSync(hide, String(left - 1)); console.error('npm error code E404'); process.exit(1); }
  }
  const [spec, field] = positional;
  const at = spec.lastIndexOf('@');
  const [pkg, wanted] = at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, 'latest'];
  const p = state().packages[pkg];
  if (!p) { console.error('E404'); process.exit(1); }
  // As npm: a bare name answers for latest, and prints nothing while it is unset.
  const resolved = p.tags[wanted] ?? wanted;
  if (!p.versions.includes(resolved)) {
    if (wanted === 'latest') process.exit(0);
    console.error('E404'); process.exit(1);
  }
  if (field === 'versions') console.log(JSON.stringify(p.versions));
  else if (field === 'version') console.log(resolved);
  else console.log(p.tags[field.replace('dist-tags.', '')] ?? '');
} else if (cmd === 'dist-tag') {
  const hold = process.env.NPM_HOLD_FILE;
  while (hold && fs.existsSync(hold)) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }
  const s = state();
  if (positional[0] === 'add') {
    const [spec, tag] = positional.slice(1);
    const at = spec.lastIndexOf('@');
    s.packages[spec.slice(0, at)].tags[tag] = spec.slice(at + 1);
  } else if (positional[0] === 'rm') {
    delete s.packages[positional[1]].tags[positional[2]];
  }
  save(s);
}
`;

// A fake gh for the holder's run status: GH_RUN_STATUS (default in_progress).
// With GH_SWAP_REPO, the first call replaces the remote lock with a new object
// before answering completed, as a successor taking the lock would.
const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const repo = process.env.GH_SWAP_REPO;
if (repo && !fs.existsSync(repo + '/.swapped')) {
  fs.writeFileSync(repo + '/.swapped', '');
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  git('push', '--quiet', 'origin', ':refs/tags/adena-wallet/mcp-promote-lock');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'tag', '-f', '-a', 'swap-lock', '-m', 'run 444.1 pid 1 nonce 1 1');
  git('push', '--quiet', 'origin', 'refs/tags/swap-lock:refs/tags/adena-wallet/mcp-promote-lock');
  console.log('completed');
  process.exit(0);
}
console.log(process.env.GH_RUN_STATUS || 'in_progress');
`;

function setup(t, packages) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adena-promote-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  const origin = path.join(dir, 'origin.git');
  git(dir, 'init', '--quiet', '--bare', origin);
  const work = path.join(dir, 'work');
  git(dir, 'clone', '--quiet', origin, work);
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'init');
  git(work, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main');

  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'npm'), FAKE_NPM, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh'), FAKE_GH, { mode: 0o755 });
  const statePath = path.join(dir, 'registry.json');
  fs.writeFileSync(statePath, JSON.stringify({ packages }));

  for (const name of PACKAGES) {
    const pkgDir = path.join(work, 'dist', name.replace('@adena-wallet/', ''));
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name }));
  }

  const env = {
    ...process.env,
    GITHUB_RUN_ID: '',
    GITHUB_RUN_ATTEMPT: '',
    GITHUB_REPOSITORY: 'onbloc/adena-wallet',
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    NPM_STATE: statePath,
    PROMOTE_INTERVAL: '0.1',
    PROMOTE_ATTEMPTS: '100',
  };
  const dirs = PACKAGES.map((name) => path.join('dist', name.replace('@adena-wallet/', '')));
  const registry = () => JSON.parse(fs.readFileSync(statePath, 'utf8')).packages;
  return { dir, work, env, dirs, registry, git };
}

const registryWith = (versions, tags) =>
  Object.fromEntries(PACKAGES.map((name) => [name, { versions, tags: { ...tags } }]));

const run = (ctx, channel, version, extraEnv = {}) =>
  spawnSync('bash', [promote, 'mcp', channel, version, ...ctx.dirs], {
    cwd: ctx.work,
    env: { ...ctx.env, ...extraEnv },
    encoding: 'utf8',
  });

const posix = { skip: process.platform === 'win32' && 'needs bash and a POSIX npm stub' };

test('moves the tag up to the newest build of the channel', posix, (t) => {
  const ctx = setup(t, registryWith(['0.1.0', '0.2.0', '0.3.0'], { latest: '0.1.0', 'ci-pending': '0.3.0' }));
  const result = run(ctx, 'latest', '0.2.0');
  assert.equal(result.status, 0, result.stderr);
  for (const name of PACKAGES) {
    assert.equal(ctx.registry()[name].tags.latest, '0.3.0');
    assert.equal(ctx.registry()[name].tags['ci-pending'], undefined);
  }
  assert.equal(ctx.git(ctx.work, 'ls-remote', 'origin', LOCK), '', 'the lock is released');
});

test('never moves a tag down, even from a stale version list', posix, (t) => {
  // The list misses 0.3.0, as a lagging registry read would, yet latest is on it.
  const ctx = setup(t, registryWith(['0.1.0', '0.2.0'], { latest: '0.3.0' }));
  const result = run(ctx, 'latest', '0.2.0');
  assert.equal(result.status, 0, result.stderr);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.3.0');
  assert.match(result.stdout, /latest stays at 0.3.0/);
});

test('reads the tags of a registry with no latest release yet', posix, (t) => {
  // Only prereleases are published, so npm has no latest to answer a bare name with.
  const ctx = setup(t, registryWith(['0.0.1-qa.1', '0.0.1-qa.2'], { qa: '0.0.1-qa.2' }));
  const result = run(ctx, 'qa', '0.0.1-qa.1');
  assert.equal(result.status, 0, result.stderr);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.qa, '0.0.1-qa.2');
  assert.match(result.stdout, /qa stays at 0.0.1-qa.2/);
});

test('fails without writing when the registry cannot be read', posix, (t) => {
  const ctx = setup(t, registryWith(['0.2.0', '0.3.0'], { latest: '0.3.0' }));
  const result = run(ctx, 'latest', '0.2.0', { NPM_FAIL_VIEW: '1' });
  assert.notEqual(result.status, 0);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.3.0');
  assert.equal(ctx.git(ctx.work, 'ls-remote', 'origin', LOCK), '', 'the lock is released on failure');
});

test('an older run waits for the lock, then leaves the newer tag alone', posix, async (t) => {
  // The reviewer's race: the older run has read a version list without 0.3.0
  // and is about to write when the newer run publishes 0.3.0. With the lock,
  // the newer run waits, reads again and moves the tag up.
  const ctx = setup(t, registryWith(['0.1.0', '0.2.0'], { latest: '0.1.0' }));
  const hold = path.join(ctx.dir, 'hold');
  fs.writeFileSync(hold, '');

  const older = spawn('bash', [promote, 'mcp', 'latest', '0.2.0', ...ctx.dirs], {
    cwd: ctx.work,
    env: { ...ctx.env, NPM_HOLD_FILE: hold },
  });
  const olderDone = new Promise((resolve) => older.on('close', resolve));

  // Wait until the older run holds the lock.
  for (let i = 0; i < 100 && ctx.git(ctx.work, 'ls-remote', 'origin', LOCK) === ''; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.notEqual(ctx.git(ctx.work, 'ls-remote', 'origin', LOCK), '', 'the older run holds the lock');

  // The newer run publishes 0.3.0 outside the lock, then promotes.
  const state = JSON.parse(fs.readFileSync(ctx.env.NPM_STATE, 'utf8'));
  for (const name of PACKAGES) state.packages[name].versions.push('0.3.0');
  fs.writeFileSync(ctx.env.NPM_STATE, JSON.stringify(state));

  const newer = spawn('bash', [promote, 'mcp', 'latest', '0.3.0', ...ctx.dirs], { cwd: ctx.work, env: ctx.env });
  const newerDone = new Promise((resolve) => newer.on('close', resolve));
  await new Promise((r) => setTimeout(r, 500));
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.1.0', 'the newer run is waiting');

  fs.rmSync(hold);
  assert.equal(await olderDone, 0);
  assert.equal(await newerDone, 0);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.3.0');
});

// Pushes a lock with subject to origin, as another run would, and returns its object.
function plantLock(ctx, subject) {
  ctx.git(ctx.work, '-c', 'user.name=t', '-c', 'user.email=t@t', 'tag', '-f', '-a', 'planted', '-m', subject);
  ctx.git(ctx.work, 'push', '--quiet', 'origin', `refs/tags/planted:${LOCK}`);
  return ctx.git(ctx.work, 'ls-remote', 'origin', LOCK).split('\t')[0];
}

const lockOf = (ctx) => ctx.git(ctx.work, 'ls-remote', 'origin', LOCK).split('\t')[0];
const longAgo = () => Math.floor(Date.now() / 1000) - 24 * 3600;

test('takes over a lock once its run has completed', posix, (t) => {
  const ctx = setup(t, registryWith(['0.2.0'], { latest: '0.1.0' }));
  plantLock(ctx, `run 111.1 pid 1 nonce 1 ${longAgo()}`);

  const result = run(ctx, 'latest', '0.2.0', { GH_RUN_STATUS: 'completed' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /taking over a lock its run no longer holds: run 111.1/);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.2.0');
  assert.equal(lockOf(ctx), '', 'the lock is released');
});

test('never takes over the lock of a run still in progress, however old', posix, (t) => {
  // The previous writer may be paused mid-write; its age proves nothing.
  const ctx = setup(t, registryWith(['0.2.0'], { latest: '0.1.0' }));
  const planted = plantLock(ctx, `run 222.1 pid 1 nonce 1 ${longAgo()}`);

  const result = run(ctx, 'latest', '0.2.0', { GH_RUN_STATUS: 'in_progress', PROMOTE_ATTEMPTS: '3' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /could not take the promotion lock/);
  assert.equal(lockOf(ctx), planted, 'the holder keeps its lock');
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.1.0');
});

test('never takes over a lock it cannot tie to a run', posix, (t) => {
  const ctx = setup(t, registryWith(['0.2.0'], { latest: '0.1.0' }));
  const planted = plantLock(ctx, `run local.1 pid 1 nonce 1 ${longAgo()}`);

  const result = run(ctx, 'latest', '0.2.0', { GH_RUN_STATUS: 'completed', PROMOTE_ATTEMPTS: '3' });
  assert.notEqual(result.status, 0);
  assert.equal(lockOf(ctx), planted);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.1.0');
});

test('does not delete a lock that was replaced while its holder was checked', posix, (t) => {
  // The first lock's run is reported completed, but a successor's lock has
  // replaced it by then; the compare-and-delete must leave the successor's.
  const ctx = setup(t, registryWith(['0.2.0'], { latest: '0.1.0' }));
  const first = plantLock(ctx, `run 333.1 pid 1 nonce 1 ${longAgo()}`);

  const result = run(ctx, 'latest', '0.2.0', { GH_SWAP_REPO: ctx.work, PROMOTE_ATTEMPTS: '3' });
  assert.notEqual(result.status, 0);
  const successor = lockOf(ctx);
  assert.notEqual(successor, '');
  assert.notEqual(successor, first, 'the successor lock is in place');
  assert.match(ctx.git(ctx.work, 'cat-file', '-p', successor), /run 444\.1/);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.1.0');
});

test('waits for npm to show a version it just published', posix, (t) => {
  const ctx = setup(t, registryWith(['0.1.0', '0.2.0'], { latest: '0.1.0', 'ci-pending': '0.2.0' }));
  const hide = path.join(ctx.dir, 'hide');
  fs.writeFileSync(hide, '3');
  const result = run(ctx, 'latest', '0.2.0', { NPM_HIDE_FILE: hide });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /waiting for npm to show/);
  for (const name of PACKAGES) assert.equal(ctx.registry()[name].tags.latest, '0.2.0');
});
