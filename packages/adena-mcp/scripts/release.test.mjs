import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import {
  compareVersions,
  highestForChannel,
  latestRelease,
  movesPinForward,
  onlyPinFiles,
  PIN_PATHS,
  pinProblems,
  pinVersion,
  planRelease,
  TAG_PREFIX,
  unixTimestamp,
} from './release.mjs';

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

test('stamps versions', () => {
  assert.equal(unixTimestamp(new Date('2026-12-01T09:30:00.123Z')), TS);
});

test('builds the version file without tags', () => {
  assert.equal(latestRelease([]), null);
  assert.deepEqual(planRelease({ channel: 'qa', tags: [], next: '0.0.1', timestamp: TS }), {
    version: `0.0.1-qa.${TS}`,
    core: '0.0.1',
    tag: tag(`0.0.1-qa.${TS}`),
    npmTag: 'qa',
    fromTag: '',
    retry: false,
  });
  assert.equal(planRelease({ channel: 'rc', tags: [], next: '0.1.0', timestamp: TS }).version, `0.1.0-rc.${TS}`);
});

test('builds qa and rc of the version file above the latest release', () => {
  const tags = [tag('0.1.0'), tag('0.1.1-qa.1795996800'), tag('0.2.0-rc.1795996800'), 'v1.22.5'];
  assert.equal(latestRelease(tags), '0.1.0');
  assert.equal(planRelease({ channel: 'qa', tags, next: '0.1.1', timestamp: TS }).version, `0.1.1-qa.${TS}`);
  assert.equal(planRelease({ channel: 'qa', tags, next: '0.3.0', timestamp: TS }).version, `0.3.0-qa.${TS}`);

  const rc = planRelease({ channel: 'rc', tags, next: '0.2.0', timestamp: TS });
  assert.equal(rc.version, `0.2.0-rc.${TS}`);
  assert.equal(rc.npmTag, 'rc');

  // A released version starts the next cycle with a bump.
  for (const channel of ['qa', 'rc']) {
    assert.throws(() => planRelease({ channel, tags, next: '0.1.0', timestamp: TS }), /bump the version first/);
  }
  assert.throws(() => planRelease({ channel: 'rc', tags, next: '0.2.0-rc.1', timestamp: TS }), /must be X.Y.Z/);
  assert.throws(() => planRelease({ channel: 'qa', tags, timestamp: TS }), /must be X.Y.Z/);
});

test('releases the core of a named rc', () => {
  const tags = [tag('0.1.0'), tag('0.2.0-rc.1795996800'), tag('0.2.0-rc.1796083200')];
  const plan = planRelease({ channel: 'release', tags, rcTag: tag('0.2.0-rc.1796083200') });
  assert.equal(plan.version, '0.2.0');
  assert.equal(plan.tag, tag('0.2.0'));
  assert.equal(plan.npmTag, 'latest');
  assert.equal(plan.fromTag, tag('0.2.0-rc.1796083200'));
  assert.equal(plan.retry, false);

  // The rc must be named, so a re-run cannot pick a newer one.
  assert.throws(() => planRelease({ channel: 'release', tags }), /rc_tag is required; the newest rc tag is adena-wallet\/mcp-v0.2.0-rc.1796083200/);
  assert.throws(() => planRelease({ channel: 'release', tags: [] }), /rc_tag is required; there is no rc yet/);
  assert.throws(() => planRelease({ channel: 'release', tags, rcTag: tag('0.9.0-rc.1') }), /does not exist/);
  assert.throws(() => planRelease({ channel: 'release', tags, rcTag: tag('0.2.0') }), /is not an rc tag/);

  // One stamp only: a tag outside the rc ruleset cannot pass as an rc.
  const forged = [...tags, tag('0.9.0-rc.1-qa.x')];
  assert.throws(() => planRelease({ channel: 'release', tags: forged, rcTag: tag('0.9.0-rc.1-qa.x') }), /is not an rc tag/);
  assert.throws(() => planRelease({ channel: 'release', tags: forged }), /the newest rc tag is adena-wallet\/mcp-v0.2.0-rc.1796083200/);

  // The released version itself passes as a retry; the workflow checks that
  // its tag is on the rc's commit. A newer rc published meanwhile is ignored.
  const retried = planRelease({
    channel: 'release',
    tags: [...tags, tag('0.2.0'), tag('0.3.0-rc.1796200000')],
    rcTag: tag('0.2.0-rc.1796083200'),
  });
  assert.equal(retried.version, '0.2.0');
  assert.equal(retried.retry, true);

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

test('re-plans the same qa or rc version from the same timestamp', () => {
  const tags = [tag('0.1.0')];
  const first = planRelease({ channel: 'qa', tags, next: '0.1.1', timestamp: '1796117400' });
  const again = planRelease({ channel: 'qa', tags: [...tags, first.tag], next: '0.1.1', timestamp: '1796117400' });
  assert.equal(again.version, first.version);
  assert.throws(() => planRelease({ channel: 'qa', tags, next: '0.1.1', timestamp: '2026-12-01' }), /timestamp must be digits/);
});

test('points each dist-tag at the newest build of its channel', () => {
  const versions = ['0.1.0', '0.2.0', '0.2.1-qa.1796000000', '0.2.1-qa.1796100000', '0.3.0-rc.1796000000', '0.2.1-3-gabc'];
  assert.equal(highestForChannel(versions, 'qa'), '0.2.1-qa.1796100000');
  assert.equal(highestForChannel(versions, 'rc'), '0.3.0-rc.1796000000');
  assert.equal(highestForChannel(versions, 'latest'), '0.2.0');
  // A late run for an older release still leaves latest on the newest one.
  assert.equal(highestForChannel(['0.3.0', '0.2.0'], 'latest'), '0.3.0');
  assert.equal(highestForChannel([], 'qa'), null);
  assert.equal(highestForChannel(['0.2.1-qa.1796000000.1', '0.2.1-qa.x'], 'qa'), null);
});

test('refuses a channel outside the allowlist', () => {
  const versions = ['0.2.1-qa.1796000000', '0.3.0-rc.1796000000'];
  for (const channel of ['qa|rc', '.*', 'q.', '', undefined]) {
    assert.throws(() => highestForChannel(versions, channel), /unknown channel/);
  }
});

test('a pin commit may change only the pin files', () => {
  assert.ok(onlyPinFiles(['packages/adena-mcp/plugin/.mcp.json', '.claude-plugin/marketplace.json']));
  assert.ok(onlyPinFiles(PIN_PATHS));
  assert.ok(!onlyPinFiles([]));
  assert.ok(!onlyPinFiles(['packages/adena-mcp/plugin/.mcp.json', 'packages/adena-mcp/scripts/release.mjs']));
  assert.ok(!onlyPinFiles(['.github/workflows/mcp-tag.yml']));
});

test('an rc reaches the version main pins but has not released', () => {
  // The initial pin, before any release.
  assert.equal(planRelease({ channel: 'rc', tags: [], next: '0.1.0', timestamp: TS, pinned: '0.1.0' }).core, '0.1.0');
  assert.equal(planRelease({ channel: 'rc', tags: [], next: '1.0.0', timestamp: TS, pinned: '0.1.0' }).core, '1.0.0');
  assert.throws(
    () => planRelease({ channel: 'rc', tags: [], next: '0.0.5', timestamp: TS, pinned: '0.1.0' }),
    /pin 0.1.0, which is not released yet/,
  );
  // A released pin, the normal state, changes nothing.
  const tags = [tag('0.1.0'), tag('0.1.0-rc.1796083200')];
  assert.equal(planRelease({ channel: 'rc', tags, next: '0.1.1', timestamp: TS, pinned: '0.1.0' }).core, '0.1.1');
  // qa only tests a build, so the pin does not bound it.
  assert.equal(planRelease({ channel: 'qa', tags: [], next: '0.0.1', timestamp: TS, pinned: '0.1.0' }).core, '0.0.1');
});

test('main\'s pin only moves forward', () => {
  assert.ok(movesPinForward('0.3.0', '0.2.0'));
  assert.ok(!movesPinForward('0.3.0', '0.3.0'));
  assert.ok(!movesPinForward('0.3.0', '0.4.0'));
  // A pin that is not a release, or unreadable, is replaced.
  assert.ok(movesPinForward('0.3.0', '0.4.0-rc.1'));
  assert.ok(movesPinForward('0.3.0', undefined));
});

test('a re-run finishes the version its first attempt reserved', () => {
  const next = '0.1.1';
  const first = planRelease({ channel: 'qa', tags: [tag('0.1.0')], next, timestamp: TS });
  assert.equal(first.version, `0.1.1-qa.${TS}`);
  assert.equal(planRelease({ channel: 'qa', tags: [tag('0.1.0'), first.tag], next, timestamp: TS }).version, first.version);
  const rc = planRelease({ channel: 'rc', tags: [tag('0.1.0')], next, timestamp: TS });
  assert.equal(planRelease({ channel: 'rc', tags: [tag('0.1.0'), rc.tag, first.tag], next, timestamp: TS }).version, rc.version);
  // A release landed between the attempts: the reserved version is no longer
  // above it, so the run plans anew and needs a bump.
  const tags = [tag('0.1.0'), tag('0.2.0'), first.tag];
  assert.throws(() => planRelease({ channel: 'qa', tags, next, timestamp: TS }), /bump the version first/);
  const second = planRelease({ channel: 'qa', tags, next: '0.2.1', timestamp: TS });
  assert.equal(second.version, `0.2.1-qa.${TS}`);
  assert.equal(planRelease({ channel: 'qa', tags: [...tags, second.tag], next: '0.2.1', timestamp: TS }).version, second.version);
  // Another run's timestamp is not reused.
  assert.equal(planRelease({ channel: 'qa', tags, next: '0.2.1', timestamp: '1796117401' }).version, '0.2.1-qa.1796117401');
});
