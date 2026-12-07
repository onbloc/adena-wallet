import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

import { build, loadConfigFromFile } from 'vite';

const root = resolve(import.meta.dirname, '..');

// Bundles `source` with the polyfill plugin from vite.config.ts and evaluates it.
const runBundled = async (t, source) => {
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, resolve(root, 'vite.config.ts'));
  const polyfills = loaded.config.plugins.flat().find(plugin => plugin?.name === 'polyfill-node');
  assert.ok(polyfills, 'polyfill plugin not found in vite.config.ts');

  const dir = mkdtempSync(join(tmpdir(), 'buffer-polyfill-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, 'entry.js');
  writeFileSync(entry, source);

  const [{ output }] = [await build({
    configFile: false,
    logLevel: 'silent',
    root: dir,
    plugins: [polyfills],
    build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'entry' } },
  })].flat();
  const code = output.find(item => item.type === 'chunk').code;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
};

// @zondax/ledger-js reads APDU responses with `readUInt8()` and no offset.
test('the injected global Buffer reads without an explicit offset', async (t) => {
  const { result } = await runBundled(
    t,
    'export const result = [Buffer.from([7]).readUInt8(), Buffer.from([1, 2]).readUInt16BE()];',
  );
  assert.deepEqual(result, [7, 258]);
});

test('an imported buffer module is the same implementation', async (t) => {
  const { result } = await runBundled(
    t,
    'import { Buffer as B } from "buffer"; export const result = B.from([7]).subarray(0, 1).readUInt8();',
  );
  assert.equal(result, 7);
});
