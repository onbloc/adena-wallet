import { spawnSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../../scripts/check-mobile-tag.sh');
const WORKFLOWS = join(__dirname, '../../../../../.github/workflows');
const BOT = 'onbloc-release[bot]';
const TAG = 'adena-wallet/mobile-v1.0.0-rc.1';
const SHA = 'a'.repeat(40);

const RECORD = { tag: TAG, object: { sha: SHA }, message: 'Made by run 42 attempt 2' };
const RUN = {
  path: '.github/workflows/mobile-rc.yml',
  event: 'workflow_dispatch',
  head_sha: SHA,
  display_title: 'Tag mobile rc.1',
  actor: { login: 'stranger' },
  triggering_actor: { login: 'releaser' },
};

interface Case {
  actor?: string;
  bot?: string;
  submitters?: string;
  refType?: string;
  record?: object;
  run?: object | null;
}

// A gh that answers through the real jq filters, only for attempt 2 of run 42; a null run makes that lookup fail.
const check = ({ actor = BOT, bot = BOT, submitters = 'releaser', refType = 'tag', record = {}, run = {} }: Case) => {
  const dir = mkdtempSync(join(tmpdir(), 'mobile-tag-requester-'));

  try {
    writeFileSync(join(dir, 'ref.json'), JSON.stringify({ object: { type: refType, sha: 'b' } }));
    writeFileSync(join(dir, 'tag.json'), JSON.stringify({ ...RECORD, ...record }));

    if (run) writeFileSync(join(dir, 'run.json'), JSON.stringify({ ...RUN, ...run }));

    writeFileSync(join(dir, 'gh'), `#!/bin/bash
case "$2" in
*/git/ref/tags/${TAG}) file=ref.json ;;
*/git/tags/b) file=tag.json ;;
*/actions/runs/42/attempts/2) file=run.json ;;
*) exit 1 ;;
esac
exec jq -r "$4" "${dir}/$file"
`);
    chmodSync(join(dir, 'gh'), 0o755);

    return spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        ACTOR: actor,
        RELEASE_BOT: bot,
        REF: `refs/tags/${TAG}`,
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
  it('checks who started the attempt that made the tag, not who started the run first', () => {
    expect(check({})).toBe(0);
    expect(check({ run: { actor: { login: 'releaser' }, triggering_actor: { login: 'stranger' } } })).not.toBe(0);
  });

  it.each<[string, Case]>([
    ['the bot started the run', { run: { triggering_actor: { login: BOT } } }],
    ['the run does not say who started it', { run: { triggering_actor: null }, submitters: 'releaser,' }],
    ['the run is of another workflow', { run: { path: '.github/workflows/mobile-qa.yml' } }],
    ['the run was not started by hand', { run: { event: 'push' } }],
    ['the run is of another commit', { run: { head_sha: 'c'.repeat(40) } }],
    ['the run asked for another label', { run: { display_title: 'Tag mobile rc.10' } }],
    ['the run cannot be read', { run: null }],
    ['the tag records another attempt', { record: { message: 'Made by run 42 attempt 1' } }],
    ['the tag records no run', { record: { message: 'v1' } }],
    ['the record is for another tag', { record: { tag: 'adena-wallet/mobile-v1.0.0-rc.2' } }],
    ['the record is for another commit', { record: { object: { sha: 'c'.repeat(40) } } }],
    ['the tag has no record', { refType: 'commit' }],
    ['the job does not expect the app', { bot: '' }],
    ['another bot pushed it', { actor: 'other[bot]' }],
  ])('refuses it when %s', (_, given) => {
    expect(check(given)).not.toBe(0);
  });

  it('is recorded the way it is read', () => {
    const read = (file: string) => readFileSync(join(WORKFLOWS, file), 'utf8');

    expect(read('_mobile-tag.yml')).toContain('message="Made by run $GITHUB_RUN_ID attempt $GITHUB_RUN_ATTEMPT"');
    expect(read('mobile-qa.yml')).toContain('format(\'Tag mobile qa.{0}\', inputs.label)');
    expect(read('mobile-rc.yml')).toContain('format(\'Tag mobile rc.{0}\', inputs.label)');
  });

  it('is expected only by the store uploads', () => {
    const uses = (file: string) => readFileSync(join(WORKFLOWS, file), 'utf8').split('RELEASE_BOT:').length - 1;

    expect(uses('_mobile-build.yml')).toBe(2);
    expect(['_mobile-tag.yml', 'mobile-release.yml', 'mobile-publish.yml'].map(uses)).toEqual([0, 0, 0]);
  });
});
