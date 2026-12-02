import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const script = resolve(import.meta.dirname, 'smoke-bundle.mjs');
const fixture = resolve(import.meta.dirname, 'fixtures/smoke');

const smoke = (env, dir = fixture) =>
  spawnSync(process.execPath, [script, dir], { encoding: 'utf8', env: { ...process.env, ...env } });

// A copy of the fixture with the setup page changed by edit.
const withSetupPage = (t, edit) => {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(fixture, dir, { recursive: true });
  edit(join(dir, 'agent-setup.html'));
  return dir;
};

test('passes when every entry loads', () => {
  const { status, stdout } = smoke({});
  assert.equal(status, 0, stdout);
  assert.match(stdout, /all entries loaded/);
});

test('fails when only the content module behind the crx loader throws', () => {
  const { status, stderr } = smoke({ SMOKE_FIXTURE_FAIL_CONTENT: '1' });
  assert.equal(status, 1);
  assert.match(stderr, /content script \(assets\/content-loader\.js\): Error: content module failed to evaluate/);
});

test('fails when the setup page loads no script', (t) => {
  const dir = withSetupPage(t, page => writeFileSync(page, '<!doctype html><html><body></body></html>'));
  const { status, stderr } = smoke({}, dir);
  assert.equal(status, 1);
  assert.match(stderr, /agent-setup\.html: no script entry/);
});

test('fails when the setup page is missing', (t) => {
  const dir = withSetupPage(t, page => rmSync(page));
  const { status, stderr } = smoke({}, dir);
  assert.equal(status, 1);
  assert.match(stderr, /agent-setup\.html: missing/);
});
