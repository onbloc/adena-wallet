import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../../scripts/check-mobile-tag.sh');
const WORKFLOWS = join(__dirname, '../../../../../.github/workflows');
const BOT = 'onbloc-release[bot]';
const SHA = 'a'.repeat(40);

const RUN = { display_title: 'Tag mobile rc.1', actor: { login: 'releaser' }, triggering_actor: { login: 'stranger' } };

interface Case {
  actor?: string;
  bot?: string;
  runs?: object[] | null;
  submitters?: string;
}

// A gh that answers with the given runs of the commit through the real jq filter; null makes that lookup fail.
const check = ({ actor = BOT, bot = BOT, runs = [RUN], submitters = 'releaser' }: Case) => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-tag-requester-'));

  try {
    if (runs) writeFileSync(join(dir, 'runs.json'), JSON.stringify({ workflow_runs: runs }));

    writeFileSync(join(dir, 'gh'), `#!/bin/bash
case "$2" in
*"/workflows/mobile-rc.yml/runs?event=workflow_dispatch&head_sha=${SHA}&"*) exec jq -r "$4" "${dir}/runs.json" ;;
esac
exit 1
`);
    chmodSync(join(dir, 'gh'), 0o755);

    return spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        ACTOR: actor,
        RELEASE_BOT: bot,
        REF: 'refs/tags/adena-wallet/mobile-v1.0.0-rc.1',
        CHANNEL: 'rc',
        ORG: 'onbloc',
        SUBMITTERS: submitters,
        TEAM: '',
        TEAM_TOKEN: '',
        GITHUB_REPOSITORY: 'onbloc/adena-wallet',
        GITHUB_SHA: SHA,
      },
    }).status;
  }
  finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('mobile tag pushed by the release app', () => {
  it('accepts a tag asked for by someone on the allow-list', () => {
    expect(check({})).toBe(0);
  });

  it.each<[string, Case]>([
    ['someone else asked for it', { runs: [{ ...RUN, actor: { login: 'stranger' } }] }],
    ['the bot asked for it', { runs: [{ ...RUN, actor: { login: BOT } }] }],
    ['the run does not say who asked', { runs: [{ ...RUN, actor: null }], submitters: 'releaser,' }],
    ['the run asked for another label', { runs: [{ ...RUN, display_title: 'Tag mobile rc.10' }] }],
    ['no run asked for it', { runs: [], submitters: '' }],
    ['the runs cannot be read', { runs: null }],
    ['the job does not expect the app', { bot: '' }],
    ['another bot pushed it', { actor: 'other[bot]' }],
  ])('refuses it when %s', (_, given) => {
    expect(check(given)).not.toBe(0);
  });

  it.each(['qa', 'rc'])('finds the title %s runs get', (channel) => {
    expect(readFileSync(join(WORKFLOWS, `mobile-${channel}.yml`), 'utf8')).toContain(`format('Tag mobile ${channel}.{0}', inputs.label)`);
  });

  it('is expected only by the store uploads', () => {
    const uses = (file: string) => readFileSync(join(WORKFLOWS, file), 'utf8').split('RELEASE_BOT:').length - 1;

    expect(uses('_mobile-build.yml')).toBe(2);
    expect(['_mobile-tag.yml', 'mobile-release.yml', 'mobile-publish.yml'].map(uses)).toEqual([0, 0, 0]);
  });
});
