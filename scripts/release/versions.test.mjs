import assert from 'node:assert/strict';
import { test } from 'node:test';

import { highestForChannel, latestRelease, planRelease, PRODUCTS } from './versions.mjs';

const { tagPrefix } = PRODUCTS.sdk;
const tag = (v) => `${tagPrefix}${v}`;
const TS = '1796117400';

test('plans sdk builds from its own tags only', () => {
  // adena-mcp's tags never count as SDK releases.
  const tags = [tag('0.1.3'), 'adena-wallet/mcp-v0.9.0', 'adena-wallet/extension-v1.24.0'];
  assert.equal(latestRelease(tags, tagPrefix), '0.1.3');
  assert.deepEqual(planRelease({ tagPrefix, channel: 'qa', tags, next: '0.1.4', timestamp: TS }), {
    version: `0.1.4-qa.${TS}`,
    core: '0.1.4',
    tag: tag(`0.1.4-qa.${TS}`),
    npmTag: 'qa',
    fromTag: '',
    retry: false,
  });
  assert.throws(() => planRelease({ tagPrefix, channel: 'rc', tags, next: '0.1.3', timestamp: TS }), /bump the version first/);
});

test('re-plans a reserved run version and releases a named rc', () => {
  const rc = planRelease({ tagPrefix, channel: 'rc', tags: [], next: '0.2.0', timestamp: TS });
  assert.equal(planRelease({ tagPrefix, channel: 'rc', tags: [rc.tag], next: '0.2.0', timestamp: TS }).retry, true);
  const release = planRelease({ tagPrefix, channel: 'release', tags: [rc.tag], rcTag: rc.tag });
  assert.equal(release.tag, tag('0.2.0'));
  assert.equal(release.npmTag, 'latest');
  assert.throws(() => planRelease({ tagPrefix, channel: 'release', tags: [rc.tag], rcTag: 'adena-wallet/mcp-v0.2.0-rc.1' }), /is not an rc tag/);
});

test('points a dist-tag at the newest build of its channel', () => {
  assert.equal(highestForChannel(['0.1.3', '0.1.4-qa.1', '0.1.4-qa.2', '0.1.4-rc.1'], 'qa'), '0.1.4-qa.2');
  assert.equal(highestForChannel(['0.1.3', '0.1.4-rc.1'], 'latest'), '0.1.3');
});
