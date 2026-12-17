import { spawnSync } from 'child_process';
import { join } from 'path';

import { runSelectServerEnv } from '../../helpers/select-server-env';

const CHECK_SCRIPT = join(__dirname, '../../../scripts/check-mobile-tag.sh');

// The actor is on the allow-list, so only the tag rule decides.
const runCheck = (ref: string) => spawnSync('bash', [CHECK_SCRIPT], {
  encoding: 'utf8',
  env: { ...process.env, ACTOR: 'releaser', REF: ref, ORG: 'onbloc', SUBMITTERS: 'releaser', TEAM: '', TEAM_TOKEN: '' },
});

const ACCEPTED = [
  'refs/tags/adena-wallet/mobile-v0.0.1-qa.0',
  'refs/tags/adena-wallet/mobile-v1.0.0-qa.relay',
  'refs/tags/adena-wallet/mobile-v1.0.0-rc.1',
  'refs/tags/adena-wallet/mobile-v1.2.3-rc.push-2.b',
];

const REFUSED = [
  '',
  'refs/heads/main',
  'refs/tags/adena-wallet/mobile-v1.0.0',
  'refs/tags/adena-wallet/mobile-v1.0.0-beta.1',
  'refs/tags/adena-wallet/mobile-v1.0.0-qa',
  'refs/tags/adena-wallet/mobile-v1.0.0-qa.',
  'refs/tags/adena-wallet/mobile-v1.0.0-qa.-',
  'refs/tags/adena-wallet/mobile-v1.0.0-qa.-a',
  'refs/tags/adena-wallet/mobile-v1.0.0-rc.x.',
  'refs/tags/adena-wallet/mobile-v1.0.0-rc.a..b',
  'refs/tags/adena-wallet/mobile-v1.0-rc.1',
  'refs/tags/adena-wallet/extension-v1.0.0-rc.1',
  'refs/tags/adena-wallet/mobile-v1.0.0-rc.1/x',
  'refs/tags/adena-wallet/mobile-v1.0.0-qa.1\nx',
];

describe('mobile QA/RC tag rule', () => {
  it.each(ACCEPTED)('accepts %p in both scripts', (ref) => {
    expect(runCheck(ref).status).toBe(0);
    expect(runSelectServerEnv(ref).status).toBe(0);
  });

  it.each(REFUSED)('refuses %p in both scripts', (ref) => {
    const check = runCheck(ref);
    const select = runSelectServerEnv(ref);

    expect(check.status).toBe(1);
    // An empty REF stops at the required-variable check before the tag rule.
    expect(check.stdout + check.stderr).toContain(ref ? 'run this from a QA/RC tag' : 'REF');
    expect(select.status).toBe(1);
    expect(select.output).toContain('is not a mobile QA/RC tag');
  });
});
