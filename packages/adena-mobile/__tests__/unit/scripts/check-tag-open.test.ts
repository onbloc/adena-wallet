import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../../scripts/check-tag-open.sh');
const FASTFILE = join(__dirname, '../../../fastlane/Fastfile');
const PREFIX = 'adena-wallet/mobile-v';

// A gh that prints the given tags and published releases; null makes that lookup fail.
const check = (version: string, channel: string, tags: string[] | null, published: string[] | null) => {
  const dir = mkdtempSync(join(tmpdir(), 'check-tag-open-'));
  const answer = (names: string[] | null, prefix: string) => (names ? `printf '%s' '${names.map(name => `${prefix}${name}\n`).join('')}'` : 'exit 1');

  try {
    writeFileSync(join(dir, 'gh'), `#!/bin/bash\ncase "$2" in\n*/releases) ${answer(published, PREFIX)} ;;\n*) ${answer(tags, `refs/tags/${PREFIX}`)} ;;\nesac\n`);
    chmodSync(join(dir, 'gh'), 0o755);

    return spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TAG: `${PREFIX}${version}`, CHANNEL: channel, GITHUB_REPOSITORY: 'onbloc/adena-wallet' },
    }).status;
  }
  finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('mobile tag open for store builds', () => {
  it('accepts an rc without a published prerelease', () => {
    expect(check('1.0.0-rc.1', 'rc', ['1.0.0-rc.1', '1.0.0-rc.10'], ['1.0.0-rc.10'])).toBe(0);
  });

  it('refuses an rc once its prerelease is published', () => {
    expect(check('1.0.0-rc.1', 'rc', ['1.0.0-rc.1'], ['1.0.0-rc.1'])).toBe(1);
  });

  it.each(['qa', 'rc'])('refuses a %s build of a released version', (channel) => {
    expect(check(`1.0.0-${channel}.1`, channel, ['1.0.0', `1.0.0-${channel}.1`], [])).toBe(1);
  });

  it('refuses when GitHub cannot be read', () => {
    expect(check('1.0.0-rc.1', 'rc', null, [])).toBe(1);
    expect(check('1.0.0-rc.1', 'rc', [], null)).toBe(1);
  });

  it.each(['upload_to_testflight(', 'upload_to_play_store('])('runs between the build and %s', (upload) => {
    const lines = readFileSync(FASTFILE, 'utf8').split('\n').map(line => line.trim());

    expect(lines[lines.indexOf(upload) - 1]).toBe('ensure_tag_open');
  });
});
