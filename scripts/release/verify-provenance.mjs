// Checks that a published npm version was built by one of our workflows from
// a given commit, and that a downloaded tarball is that version's.
//
//   node scripts/release/verify-provenance.mjs --package NAME --version X --tarball FILE \
//     --repository https://github.com/OWNER/REPO --ref refs/heads/main \
//     --workflows .github/workflows/a.yml[,…] --commit SHA
//
// Reads the SLSA provenance the registry stores for the version, which npm
// checked against its Sigstore signature at publish. Prints integrity=<sha512>
// of the tarball for GITHUB_OUTPUT.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseFlags } from './versions.mjs';

const REGISTRY = 'https://registry.npmjs.org';
const SLSA = 'https://slsa.dev/provenance/v1';

// Returns the problems found; empty when the provenance matches.
export function provenanceProblems(attestations, { tarballSha512, repository, ref, workflows, commit }) {
  const slsa = attestations?.attestations?.find((a) => a.predicateType === SLSA);
  if (!slsa) return ['no SLSA provenance'];
  const statement = JSON.parse(Buffer.from(slsa.bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
  const problems = [];
  const digests = (statement.subject ?? []).map((s) => s.digest?.sha512);
  if (!digests.includes(tarballSha512)) problems.push('the tarball is not the attested package');
  const workflow = statement.predicate?.buildDefinition?.externalParameters?.workflow ?? {};
  if (workflow.repository !== repository) problems.push(`built in ${workflow.repository}, not ${repository}`);
  if (workflow.ref !== ref) problems.push(`built from ${workflow.ref}, not ${ref}`);
  if (!workflows.includes(workflow.path)) problems.push(`built by ${workflow.path}, not ${workflows.join(' or ')}`);
  const built = statement.predicate?.buildDefinition?.resolvedDependencies?.[0]?.digest?.gitCommit;
  if (built !== commit) problems.push(`built from commit ${built}, not ${commit}`);
  return problems;
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
  return response.json();
}

async function main(argv) {
  const flags = parseFlags(argv);
  const name = flags.package;
  const spec = `${encodeURIComponent(name)}@${flags.version}`;
  const tarball = fs.readFileSync(flags.tarball);
  const sha512 = createHash('sha512').update(tarball).digest();
  const integrity = `sha512-${sha512.toString('base64')}`;

  const manifest = await getJson(`${REGISTRY}/${encodeURIComponent(name)}/${flags.version}`);
  if (manifest.dist?.integrity !== integrity) {
    throw new Error(`${name}@${flags.version}: the tarball does not match the registry's integrity`);
  }
  const problems = provenanceProblems(await getJson(`${REGISTRY}/-/npm/v1/attestations/${spec}`), {
    tarballSha512: sha512.toString('hex'),
    repository: flags.repository,
    ref: flags.ref,
    workflows: flags.workflows.split(','),
    commit: flags.commit,
  });
  if (problems.length > 0) {
    throw new Error(`${name}@${flags.version}: ${problems.join('; ')}`);
  }
  console.log(`integrity=${integrity}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
