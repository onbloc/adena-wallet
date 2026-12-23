import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../../scripts/check-latest-release.sh');
const WORKFLOW = join(__dirname, '../../../../../.github/workflows/mobile-publish.yml');
const PREFIX = 'refs/tags/adena-wallet/mobile-v';

// A gh that prints the given versions as the repository's tags, or fails.
const check = (tag: string, versions: string[] | null) => {
  const dir = mkdtempSync(join(tmpdir(), 'check-latest-release-'));

  try {
    writeFileSync(join(dir, 'refs'), (versions ?? []).map(version => `${PREFIX}${version}\n`).join(''));
    writeFileSync(join(dir, 'gh'), versions ? `#!/bin/bash\ncat '${dir}/refs'\n` : '#!/bin/bash\nexit 1\n');
    chmodSync(join(dir, 'gh'), 0o755);

    return spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TAG: tag, GITHUB_REPOSITORY: 'onbloc/adena-wallet' },
    }).status;
  }
  finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('newest mobile release check', () => {
  it('accepts the newest release, ignoring qa and rc tags', () => {
    expect(check('adena-wallet/mobile-v1.10.0', ['1.9.0', '1.10.0', '1.11.0-rc.1', '1.11.0-qa.1'])).toBe(0);
  });

  it('refuses a release once a newer one is tagged', () => {
    expect(check('adena-wallet/mobile-v1.0.0', ['1.0.0'])).toBe(0);
    expect(check('adena-wallet/mobile-v1.0.0', ['1.0.0', '1.1.0'])).toBe(1);
  });

  it('refuses when no release is found or the tags cannot be read', () => {
    expect(check('adena-wallet/mobile-v1.0.0', [])).toBe(1);
    expect(check('adena-wallet/mobile-v1.0.0', null)).toBe(1);
  });

  it.each(['ios', 'android'])('runs in the %s job right before the submission', (store) => {
    const steps = readFileSync(WORKFLOW, 'utf8').split(`\n  ${store}:\n`)[1].split(/\n {2}\w+:\n/)[0].split('\n      - ');
    const submit = steps.findIndex(step => step.includes(`fastlane ${store} submit`));

    expect(submit).toBeGreaterThan(0);
    expect(steps[submit - 1]).toContain('scripts/check-latest-release.sh');
  });
});
