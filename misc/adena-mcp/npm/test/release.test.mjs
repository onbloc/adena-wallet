import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  bumpVersion,
  compareVersions,
  latestRelease,
  pinProblems,
  pinVersion,
  planRelease,
  TAG_PREFIX,
  unixTimestamp,
} from '../release.mjs';

const tag = (v) => `${TAG_PREFIX}${v}`;
const TS = '1796117400';

test('orders versions by semver precedence', () => {
  const ordered = [
    '0.1.0-qa.1796083200',
    '0.1.0-qa.1796169600',
    '0.1.0-rc.1796083200',
    '0.1.0',
    '0.1.1-qa.1795996800',
    '0.2.0',
  ];
  for (let i = 1; i < ordered.length; i += 1) {
    assert.ok(compareVersions(ordered[i - 1], ordered[i]) < 0, `${ordered[i - 1]} < ${ordered[i]}`);
  }
  assert.ok(compareVersions('0.1.0-qa.9', '0.1.0-qa.10') < 0);
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
});

test('bumps and stamps versions', () => {
  assert.equal(bumpVersion('1.2.3', 'patch'), '1.2.4');
  assert.equal(bumpVersion('1.2.3', 'minor'), '1.3.0');
  assert.equal(bumpVersion('1.2.3', 'major'), '2.0.0');
  assert.equal(unixTimestamp(new Date('2026-12-01T09:30:00.123Z')), TS);
});

test('starts from 0.0.1 without tags', () => {
  assert.equal(latestRelease([]), null);
  assert.deepEqual(planRelease({ channel: 'qa', tags: [], timestamp: TS }), {
    version: `0.0.1-qa.${TS}`,
    core: '0.0.1',
    tag: tag(`0.0.1-qa.${TS}`),
    npmTag: 'qa',
    alsoTags: [],
    fromTag: '',
  });
  assert.equal(planRelease({ channel: 'rc', tags: [], bump: 'minor', timestamp: TS }).version, `0.1.0-rc.${TS}`);
});

test('builds qa and rc above the latest release', () => {
  const tags = [tag('0.1.0'), tag('0.1.1-qa.1795996800'), tag('0.2.0-rc.1795996800'), 'v1.22.5'];
  assert.equal(latestRelease(tags), '0.1.0');
  assert.equal(planRelease({ channel: 'qa', tags, timestamp: TS }).version, `0.1.1-qa.${TS}`);
  // qa ignores a requested version: its X.Y.Z always follows the latest release.
  assert.equal(planRelease({ channel: 'qa', tags, version: '0.3.0', timestamp: TS }).version, `0.1.1-qa.${TS}`);
  assert.equal(planRelease({ channel: 'rc', tags, version: '0.3.0', timestamp: TS }).version, `0.3.0-rc.${TS}`);

  const rc = planRelease({ channel: 'rc', tags, bump: 'minor', timestamp: TS });
  assert.equal(rc.version, `0.2.0-rc.${TS}`);
  assert.equal(rc.npmTag, 'rc');
  // qa keeps pointing at qa builds; testers on @qa never move to an rc.
  assert.deepEqual(rc.alsoTags, []);

  assert.throws(() => planRelease({ channel: 'rc', tags, version: '0.1.0' }), /above the latest release/);
  assert.throws(() => planRelease({ channel: 'rc', tags, version: '0.2.0-rc.1' }), /must be X.Y.Z/);
});

test('releases the core of an rc', () => {
  const tags = [tag('0.1.0'), tag('0.2.0-rc.1795996800'), tag('0.2.0-rc.1796083200')];
  const latest = planRelease({ channel: 'release', tags });
  assert.equal(latest.version, '0.2.0');
  assert.equal(latest.tag, tag('0.2.0'));
  assert.equal(latest.npmTag, 'latest');
  assert.equal(latest.fromTag, tag('0.2.0-rc.1796083200'));

  const chosen = planRelease({ channel: 'release', tags, rcTag: tag('0.2.0-rc.1795996800') });
  assert.equal(chosen.fromTag, tag('0.2.0-rc.1795996800'));

  assert.throws(() => planRelease({ channel: 'release', tags: [] }), /no rc tag/);
  assert.throws(() => planRelease({ channel: 'release', tags, rcTag: tag('0.9.0-rc.1') }), /does not exist/);
  assert.throws(() => planRelease({ channel: 'release', tags: [...tags, tag('0.2.0')] }), /already released/);

  // An old rc whose version was never released cannot become latest.
  const later = [tag('0.2.0-rc.1795996800'), tag('0.3.0-rc.1796083200'), tag('0.3.0')];
  assert.throws(
    () => planRelease({ channel: 'release', tags: later, rcTag: tag('0.2.0-rc.1795996800') }),
    /above the latest release 0.3.0/,
  );
});

test('pins the plugin files without touching other content', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adena-pin-'));
  const launcher = path.join(dir, 'mcp.json');
  const manifest = path.join(dir, 'plugin.json');
  const marketplace = path.join(dir, 'marketplace.json');
  fs.writeFileSync(launcher, '{\n  "args": ["-y", "@adena-wallet/mcp@0.1.0"]\n}\n');
  fs.writeFileSync(manifest, '{\n  "name": "adena",\n  "version": "0.1.0",\n  "keywords": []\n}\n');
  fs.writeFileSync(marketplace, '{\n  "plugins": [{ "version": "0.1.0" }]\n}\n');
  const files = { launchers: [launcher], manifests: [manifest] };

  assert.equal(pinProblems('0.2.0', files).length, 2);
  pinVersion('0.2.0', files, marketplace);
  assert.deepEqual(pinProblems('0.2.0', files), []);
  assert.equal(fs.readFileSync(manifest, 'utf8'), '{\n  "name": "adena",\n  "version": "0.2.0",\n  "keywords": []\n}\n');
  assert.match(fs.readFileSync(marketplace, 'utf8'), /"version": "0.2.0"/);
  fs.rmSync(dir, { recursive: true });
});
