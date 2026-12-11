import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/_sdk-publish.yml'), 'utf8');

// The step's lines, from its "- name:" to the next step.
function step(name) {
  const lines = workflow.split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.notEqual(start, -1, `no step ${name}`);
  const end = lines.findIndex((l, i) => i > start && /^ {6}(- |# )/.test(l));
  return lines.slice(start, end === -1 ? undefined : end);
}

// The run script, and the bash flags GitHub uses for the step's shell.
function runScript(lines) {
  const at = lines.findIndex((l) => l.trim() === 'run: |');
  const script = lines.slice(at + 1).map((l) => l.replace(/^ {10}/, '')).join('\n');
  const flags = lines.some((l) => l.trim() === 'shell: bash') ? ['--noprofile', '--norc', '-eo', 'pipefail'] : ['-e'];
  return { script, flags };
}

function repack({ verifierFails }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-repack-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(dir, 'calls');
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  stub('npm', `echo "npm $*" >> "${calls}"; [ "$1" = pack ] && [ "\${2#@}" != "$2" ] && touch "adena-wallet-sdk-$FROM_VERSION.tgz"; exit 0`);
  stub('node', verifierFails ? `echo "provenance mismatch" >&2; exit 1` : `echo integrity=sha512-ok`);
  stub('tar', `echo "tar $*" >> "${calls}"; mkdir -p package`);
  const { script, flags } = runScript(step('Repack the rc'));
  const output = path.join(dir, 'output');
  fs.writeFileSync(output, '');
  const result = spawnSync('bash', [...flags, '-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: output,
      GITHUB_WORKSPACE: repoRoot,
      GITHUB_REPOSITORY: 'onbloc/adena-wallet',
      FROM_VERSION: '0.1.4-rc.1',
      VERSION: '0.1.4',
      REF: 'a'.repeat(40),
    },
  });
  const log = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
  const out = fs.readFileSync(output, 'utf8');
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, log, out };
}

test('a failed provenance check stops the release repack', () => {
  const { status, log, out } = repack({ verifierFails: true });
  assert.notEqual(status, 0);
  assert.doesNotMatch(log, /^tar /m, 'unpacked the rc after a failed check');
  assert.doesNotMatch(log, /npm pkg set/, 'set the version after a failed check');
  assert.doesNotMatch(out, /integrity=/);
});

test('a checked rc is repacked and its integrity is passed on', () => {
  const { status, log, out } = repack({ verifierFails: false });
  assert.equal(status, 0);
  assert.match(log, /^tar /m);
  assert.match(log, /npm pkg set version=0\.1\.4/);
  assert.match(out, /^integrity=sha512-ok$/m);
});
