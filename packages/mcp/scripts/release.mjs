// Plans adena-mcp releases from the git tags and keeps the plugin files pinned.
//
//   node scripts/release.mjs plan --channel qa|rc|release [--rc-tag TAG]
//     qa and rc build the version in package.json
//   node scripts/release.mjs highest --channel qa|rc|latest --versions '<json array>' [--include X]
//     prints the newest published version of a channel, for its dist-tag
//   node scripts/release.mjs newer --version A --than B   exits 0 if A is above B (or B is empty)
//   node scripts/release.mjs pinned --version X.Y.Z   exits 1 unless the plugin files pin X.Y.Z
//   node scripts/release.mjs pin --version X.Y.Z      pins the plugin files to X.Y.Z
//   node scripts/release.mjs pin-commit --files a,b   exits 1 unless the repo paths are pin files only
//   node scripts/release.mjs moves-pin --version X.Y.Z  exits 3 when the files pin a newer release than X.Y.Z
//
// Tags are adena-wallet/mcp-v<version>. The version math is shared with the
// SDK in scripts/release/versions.mjs; this file adds the plugin pins.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as shared from '../../../scripts/release/versions.mjs';

export const TAG_PREFIX = shared.PRODUCTS.mcp.tagPrefix;
export const { compareVersions, highestForChannel, parseVersion, unixTimestamp } = shared;

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.dirname(scriptsDir);
const repoRoot = path.resolve(moduleDir, '..', '..');

// Files that launch the server, and manifests whose version is the plugin's.
export const PLUGIN_LAUNCHERS = ['plugin/.mcp.json', 'plugin/mcp.json', 'plugin/gemini-extension.json'];
export const PLUGIN_MANIFESTS = [
  'plugin/.claude-plugin/plugin.json',
  'plugin/.codex-plugin/plugin.json',
  'plugin/.cursor-plugin/plugin.json',
  'plugin/gemini-extension.json',
];
const MARKETPLACE = path.join(repoRoot, '.claude-plugin', 'marketplace.json');
// The version the next release will have; bumped by scripts/bump-version.mjs.
const VERSION_FILE = path.join(moduleDir, 'package.json');

// The version the plugin files pin, or undefined when they cannot be read.
export function pinnedVersion(files = pluginFiles()) {
  try {
    return JSON.parse(read(files.manifests[0])).version;
  } catch {
    return undefined;
  }
}

// main's pin only moves forward: a late or retried release, or a stale
// registry read, must not replace a newer pin.
export function movesPinForward(target, current) {
  const parsed = parseVersion(current);
  return !parsed || parsed.pre !== '' || compareVersions(target, current) > 0;
}

// Repository paths a pin commit may change.
const moduleRepoPath = path.relative(repoRoot, moduleDir).split(path.sep).join('/');
export const PIN_PATHS = [
  ...new Set([...PLUGIN_LAUNCHERS, ...PLUGIN_MANIFESTS].map((f) => `${moduleRepoPath}/${f}`)),
  '.claude-plugin/marketplace.json',
];

// An rc pin commit sits off main, so release accepts it only if it changes
// nothing but the pin files.
export function onlyPinFiles(changed) {
  return changed.length > 0 && changed.every((file) => PIN_PATHS.includes(file));
}

export const latestRelease = (tags) => shared.latestRelease(tags, TAG_PREFIX);

// Decides the version, tag and npm dist-tags for a run. qa and rc build next,
// the version in package.json, stamped with the run's timestamp. next
// must be above the latest release, so npx and the host upgrade treat the
// build as newer; once it is released, the next cycle starts with a bump.
//
// pinned is the version the plugin files on the run's commit pin. main moves
// its pin only forward, so while it pins a version not released yet, an rc
// must be at least that version, or its release would leave main's pin on an
// unpublished version.
export function planRelease({ pinned, ...args }) {
  const plan = shared.planRelease({ tagPrefix: TAG_PREFIX, ...args });
  const released = latestRelease(args.tags);
  const awaited = parseVersion(pinned) && !parseVersion(pinned).pre && (!released || compareVersions(pinned, released) > 0);
  if (args.channel === 'rc' && !plan.retry && awaited && compareVersions(plan.core, pinned) < 0) {
    throw new Error(`the plugin files pin ${pinned}, which is not released yet; an rc must be ${pinned} or above`);
  }
  return plan;
}

const read = (file) => fs.readFileSync(file, 'utf8');

export function pluginFiles(root = moduleDir) {
  return {
    launchers: PLUGIN_LAUNCHERS.map((f) => path.join(root, f)),
    manifests: PLUGIN_MANIFESTS.map((f) => path.join(root, f)),
  };
}

// Problems that keep the plugin files from launching and naming version.
export function pinProblems(version, files = pluginFiles()) {
  const problems = [];
  for (const file of files.launchers) {
    if (!read(file).includes(`"@adena-wallet/mcp@${version}"`)) problems.push(`${file} must launch @adena-wallet/mcp@${version}`);
  }
  for (const file of files.manifests) {
    const found = JSON.parse(read(file)).version;
    if (found !== version) problems.push(`${file} has version ${found}, want ${version}`);
  }
  return problems;
}

// Rewrites only the pinned values, keeping each file's formatting.
export function pinVersion(version, files = pluginFiles(), marketplace = MARKETPLACE) {
  for (const file of files.launchers) {
    fs.writeFileSync(file, read(file).replace(/"@adena-wallet\/mcp@[^"]*"/g, `"@adena-wallet/mcp@${version}"`));
  }
  for (const file of [...files.manifests, ...(marketplace && fs.existsSync(marketplace) ? [marketplace] : [])]) {
    fs.writeFileSync(file, read(file).replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`));
  }
}

function main([command, ...rest]) {
  const flags = shared.parseFlags(rest);
  if (command === 'plan') {
    const plan = planRelease({
      channel: flags.channel,
      tags: shared.gitTags(TAG_PREFIX),
      next: JSON.parse(read(VERSION_FILE)).version,
      rcTag: flags['rc-tag'] || undefined,
      timestamp: flags.timestamp || undefined,
      pinned: pinnedVersion(),
    });
    shared.printPlan(plan);
    return 0;
  }
  const code = shared.sharedCommand(command, flags);
  if (code !== undefined) return code;
  if (command === 'pinned') {
    const problems = pinProblems(shared.requireCore(flags.version, '--version'));
    for (const problem of problems) console.error(problem);
    return problems.length === 0 ? 0 : 1;
  }
  if (command === 'pin') {
    pinVersion(shared.requireCore(flags.version, '--version'));
    return 0;
  }
  if (command === 'moves-pin') {
    return movesPinForward(shared.requireCore(flags.version, '--version'), pinnedVersion()) ? 0 : 3;
  }
  if (command === 'pin-commit') {
    return onlyPinFiles((flags.files ?? '').split(',').filter(Boolean)) ? 0 : 1;
  }
  throw new Error('usage: release.mjs plan|highest|newer|pinned|pin|pin-commit|moves-pin [flags]');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
