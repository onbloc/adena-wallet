#!/usr/bin/env node
// Checks mobile-build.json, the record an rc's GitHub prerelease keeps of its store builds, against the workflow run
// it names: release assets can be replaced, a run cannot. Prints version, ios and android for GITHUB_OUTPUT.
// Usage: node scripts/check-rc-build.mjs <record.json> <run.json> <commit> <version>
import { readFileSync } from 'node:fs';

const [recordPath, runPath, commit, version] = process.argv.slice(2);
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const record = read(recordPath);
const run = read(runPath);
const problems = [];

if (record.version !== version) problems.push(`the record is for ${record.version}, not ${version}`);

if (record.commit !== commit) problems.push(`the record is for commit ${record.commit}, not ${commit}`);

if (!String(record.rcTag).startsWith(`adena-wallet/mobile-v${version}-rc.`)) problems.push(`${record.rcTag} is not an rc of ${version}`);

if (run.id !== record.runId) problems.push(`run ${run.id} is not the recorded ${record.runId}`);

if (String(run.path).split('@')[0] !== '.github/workflows/mobile-rc.yml') problems.push(`built by ${run.path}, not mobile-rc.yml`);

if (run.head_sha !== commit) problems.push(`the run built ${run.head_sha}, not ${commit}`);

if (run.head_branch !== record.rcTag) problems.push(`the run built ${run.head_branch}, not ${record.rcTag}`);

// Same rule as the build-number job of _mobile-build.yml, plus the run's attempts.
const base = Math.floor(Date.parse(run.created_at) / 60000) * 20 + 10;

for (const store of ['ios', 'android']) {
  const build = record[store];

  if (!(Number.isInteger(build) && build > base && build <= base + Math.min(run.run_attempt, 9))) problems.push(`${store} build ${build} is not from the run`);
}

if (problems.length > 0) {
  console.error(problems.map(problem => `::error::${problem}`).join('\n'));
  process.exit(1);
}

console.log(`version=${version}\nios=${record.ios}\nandroid=${record.android}`);
