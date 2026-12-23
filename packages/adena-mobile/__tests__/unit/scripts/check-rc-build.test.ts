import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../../scripts/check-rc-build.mjs');
const COMMIT = 'a'.repeat(40);
const RC_TAG = 'adena-wallet/mobile-v1.0.0-rc.1';
const CREATED = '2026-12-23T04:30:03Z';
const BASE = Math.floor(Date.parse(CREATED) / 60000) * 20 + 10;

const RECORD = { version: '1.0.0', commit: COMMIT, rcTag: RC_TAG, runId: 7, ios: BASE + 1, android: BASE + 2 };
const RUN = { id: 7, path: '.github/workflows/mobile-rc.yml', head_sha: COMMIT, head_branch: RC_TAG, created_at: CREATED, run_attempt: 2 };

const check = (record: object = {}, run: object = {}, version = '1.0.0') => {
  const dir = mkdtempSync(join(tmpdir(), 'check-rc-build-'));

  try {
    writeFileSync(join(dir, 'record.json'), JSON.stringify({ ...RECORD, ...record }));
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ ...RUN, ...run }));

    return spawnSync(process.execPath, [SCRIPT, join(dir, 'record.json'), join(dir, 'run.json'), COMMIT, version], { encoding: 'utf8' });
  }
  finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('rc build record', () => {
  it('prints the builds of a matching run', () => {
    const result = check();

    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`version=1.0.0\nios=${BASE + 1}\nandroid=${BASE + 2}\n`);
  });

  it('accepts a run path that names its ref', () => {
    expect(check({}, { path: `.github/workflows/mobile-rc.yml@refs/tags/${RC_TAG}` }).status).toBe(0);
  });

  it.each([
    ['another version', { version: '1.0.1' }, {}],
    ['another commit', { commit: 'b'.repeat(40) }, {}],
    ['a qa tag', { rcTag: 'adena-wallet/mobile-v1.0.0-qa.1' }, { head_branch: 'adena-wallet/mobile-v1.0.0-qa.1' }],
    ['another run', { runId: 8 }, {}],
    ['a qa run', {}, { path: '.github/workflows/mobile-qa.yml' }],
    ['a run of another commit', {}, { head_sha: 'b'.repeat(40) }],
    ['a run of another tag', {}, { head_branch: 'adena-wallet/mobile-v1.0.0-rc.2' }],
    ['an ios build of another run', { ios: BASE + 21 }, {}],
    ['a build of an attempt that never ran', { ios: BASE + 3 }, {}],
    ['a qa build of the same minute', { ios: BASE - 9 }, {}],
    ['an android build of another run', { android: BASE }, {}],
    ['a build that is not a number', { ios: `${BASE + 1}` }, {}],
  ])('refuses %s', (_name, record, run) => {
    const result = check(record, run);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('::error::');
  });

  it('refuses a record that is not for the released version', () => {
    expect(check({}, {}, '1.0.1').status).toBe(1);
  });
});
