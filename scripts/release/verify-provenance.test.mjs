import assert from 'node:assert/strict';
import { test } from 'node:test';

import { provenanceProblems } from './verify-provenance.mjs';

const SHA = 'a'.repeat(128);
const COMMIT = '0d104031b90a2483f96803008a47d346032576d1';
const expected = {
  tarballSha512: SHA,
  repository: 'https://github.com/onbloc/adena-wallet',
  ref: 'refs/heads/main',
  workflows: ['.github/workflows/sdk-tag.yml', '.github/workflows/_sdk-publish.yml'],
  commit: COMMIT,
};

// The shape the registry serves, as for @adena-wallet/mcp@0.1.0.
const attestations = ({ sha = SHA, ref = 'refs/heads/main', path = '.github/workflows/sdk-tag.yml', commit = COMMIT } = {}) => ({
  attestations: [
    {
      predicateType: 'https://slsa.dev/provenance/v1',
      bundle: {
        dsseEnvelope: {
          payload: Buffer.from(
            JSON.stringify({
              subject: [{ name: 'pkg:npm/%40adena-wallet/sdk@0.1.4-rc.1', digest: { sha512: sha } }],
              predicate: {
                buildDefinition: {
                  externalParameters: { workflow: { ref, repository: 'https://github.com/onbloc/adena-wallet', path } },
                  resolvedDependencies: [{ uri: 'git+https://github.com/onbloc/adena-wallet@refs/heads/main', digest: { gitCommit: commit } }],
                },
              },
            }),
          ).toString('base64'),
        },
      },
    },
  ],
});

test('accepts an rc built by the sdk workflows on main from the commit', () => {
  assert.deepEqual(provenanceProblems(attestations(), expected), []);
  assert.deepEqual(provenanceProblems(attestations({ path: '.github/workflows/_sdk-publish.yml' }), expected), []);
});

test('refuses another tarball, branch, workflow or commit', () => {
  assert.match(provenanceProblems(attestations({ sha: 'b'.repeat(128) }), expected).join(), /not the attested package/);
  assert.match(provenanceProblems(attestations({ ref: 'refs/heads/feature' }), expected).join(), /not refs\/heads\/main/);
  assert.match(provenanceProblems(attestations({ path: '.github/workflows/other.yml' }), expected).join(), /built by/);
  assert.match(provenanceProblems(attestations({ commit: 'c'.repeat(40) }), expected).join(), /built from commit/);
  assert.deepEqual(provenanceProblems({ attestations: [] }, expected), ['no SLSA provenance']);
});
