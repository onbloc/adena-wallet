// Plans adena-mcp releases from the git tags and keeps the plugin files pinned.
//
//   node npm/release.mjs plan --channel qa|rc|release [--version X.Y.Z] [--bump patch|minor|major] [--rc-tag TAG]
//     (--version and --bump apply to rc only)
//   node npm/release.mjs highest --channel qa|rc|latest --versions '<json array>' [--include X]
//     prints the newest published version of a channel, for its dist-tag
//   node npm/release.mjs newer --version A --than B   exits 0 if A is above B (or B is empty)
//   node npm/release.mjs pinned --version X.Y.Z   exits 1 unless the plugin files pin X.Y.Z
//   node npm/release.mjs pin --version X.Y.Z      pins the plugin files to X.Y.Z
//   node npm/release.mjs pin-commit --files a,b   exits 1 unless the repo paths are pin files only
//   node npm/release.mjs moves-pin --version X.Y.Z  exits 3 when the files pin a newer release than X.Y.Z
//
// Tags are adena-wallet/mcp-v<version>. qa and rc versions are X.Y.Z-qa.<unix
// seconds> and X.Y.Z-rc.<unix seconds>; a release is the core of an rc.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TAG_PREFIX = 'adena-wallet/mcp-v';
const PRERELEASE_CHANNELS = ['qa', 'rc'];

const npmDir = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.dirname(npmDir);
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
export const PIN_PATHS = [
  ...new Set([...PLUGIN_LAUNCHERS, ...PLUGIN_MANIFESTS].map((f) => `misc/adena-mcp/${f}`)),
  '.claude-plugin/marketplace.json',
];

// An rc pin commit sits off main, so release accepts it only if it changes
// nothing but the pin files.
export function onlyPinFiles(changed) {
  return changed.length > 0 && changed.every((file) => PIN_PATHS.includes(file));
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function parseVersion(version) {
  const match = SEMVER.exec(version ?? '');
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? '' };
}

const isNumeric = (s) => /^\d+$/.test(s);

function compareIdentifier(a, b) {
  if (isNumeric(a) && isNumeric(b)) {
    return a.length !== b.length ? a.length - b.length : a.localeCompare(b);
  }
  if (isNumeric(a)) return -1;
  if (isNumeric(b)) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

// Semver precedence: core first, a release above its prereleases, then the
// prerelease identifiers one by one.
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] - right.core[i];
  }
  if (!left.pre || !right.pre) return (left.pre ? -1 : 0) - (right.pre ? -1 : 0);
  const l = left.pre.split('.');
  const r = right.pre.split('.');
  for (let i = 0; i < l.length && i < r.length; i += 1) {
    const c = compareIdentifier(l[i], r[i]);
    if (c !== 0) return c;
  }
  return l.length - r.length;
}

export function bumpVersion(version, part) {
  const [major, minor, patch] = parseVersion(version).core;
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  if (part === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`unknown bump ${part}; use patch, minor or major`);
}

// Ten digits until 2286, so builds also sort as plain numbers.
export function unixTimestamp(date = new Date()) {
  return String(Math.floor(date.getTime() / 1000));
}

const versionsOf = (tags) =>
  tags.filter((tag) => tag.startsWith(TAG_PREFIX)).map((tag) => tag.slice(TAG_PREFIX.length)).filter(parseVersion);

const highest = (versions) => versions.sort(compareVersions).at(-1) ?? null;

export const latestRelease = (tags) => highest(versionsOf(tags).filter((v) => !parseVersion(v).pre));

// Channel builds carry exactly one stamp, X.Y.Z-rc.<n> or X.Y.Z-qa.<n>, so a
// tag such as X.Y.Z-rc.1-qa.x is neither.
const RC_PRERELEASE = /^rc\.[1-9]\d*$/;

export const latestRc = (tags) => highest(versionsOf(tags).filter((v) => RC_PRERELEASE.test(parseVersion(v).pre)));

function requireCore(version, name) {
  const parsed = parseVersion(version);
  if (!parsed || parsed.pre) throw new Error(`${name} must be X.Y.Z, got ${JSON.stringify(version)}`);
  return version;
}

function isRunVersion(version, channel, timestamp) {
  const parsed = parseVersion(version);
  return Boolean(parsed) && parsed.pre === `${channel}.${timestamp}`;
}

// Decides the version, tag and npm dist-tags for a run. A qa build is told
// apart by its timestamp alone; its X.Y.Z is always the patch after the latest
// release, which keeps qa and rc above it so npx and the host upgrade treat
// them as newer.
//
// pinned is the version the plugin files on the run's commit pin. main moves
// its pin only forward, so while it pins a version not released yet, an rc
// must be at least that version, or its release would leave main's pin on an
// unpublished version.
export function planRelease({ channel, tags, version, bump = 'patch', rcTag, timestamp = unixTimestamp(), pinned }) {
  const released = latestRelease(tags);

  if (channel === 'qa' || channel === 'rc') {
    if (!/^\d+$/.test(timestamp)) throw new Error(`timestamp must be digits, got ${JSON.stringify(timestamp)}`);
    // A run tags its version before uploading anything, so a re-run of the
    // same run finds it and finishes that version, as long as it is still
    // above the latest release; otherwise it plans a new one above it.
    const reserved = highest(
      tags
        .filter((t) => t.startsWith(TAG_PREFIX))
        .map((t) => t.slice(TAG_PREFIX.length))
        .filter((v) => isRunVersion(v, channel, timestamp) && (!released || compareVersions(v, released) > 0)),
    );
    if (reserved) {
      const core = parseVersion(reserved).core.join('.');
      return { version: reserved, core, tag: `${TAG_PREFIX}${reserved}`, npmTag: channel, fromTag: '', retry: true };
    }
    let core =
      channel === 'rc' && version ? requireCore(version, 'version') : bumpVersion(released ?? '0.0.0', channel === 'qa' ? 'patch' : bump);
    if (released && compareVersions(core, released) <= 0) {
      throw new Error(`${core} must be above the latest release ${released}`);
    }
    const awaited = parseVersion(pinned) && !parseVersion(pinned).pre && (!released || compareVersions(pinned, released) > 0);
    if (channel === 'rc' && awaited && compareVersions(core, pinned) < 0) {
      if (version) {
        throw new Error(`the plugin files pin ${pinned}, which is not released yet; an rc must be ${pinned} or above`);
      }
      core = pinned;
    }
    const full = `${core}-${channel}.${timestamp}`;
    return { version: full, core, tag: `${TAG_PREFIX}${full}`, npmTag: channel, fromTag: '', retry: false };
  }

  if (channel === 'release') {
    // Named explicitly, so a re-run releases the same rc even if a newer one
    // was published meanwhile.
    if (!rcTag) {
      const newest = latestRc(tags);
      throw new Error(`rc_tag is required${newest ? `; the newest rc tag is ${TAG_PREFIX}${newest} (check it is on npm)` : '; there is no rc yet'}`);
    }
    const rc = rcTag.startsWith(TAG_PREFIX) ? rcTag.slice(TAG_PREFIX.length) : rcTag;
    if (!RC_PRERELEASE.test(parseVersion(rc)?.pre ?? '')) {
      throw new Error(`${rcTag} is not an rc tag`);
    }
    if (!tags.includes(`${TAG_PREFIX}${rc}`)) throw new Error(`tag ${TAG_PREFIX}${rc} does not exist`);
    const core = parseVersion(rc).core.join('.');
    // latest must never move back to an older version. The latest release
    // itself passes only as a retry, which the workflow accepts when its tag
    // is on the rc's commit.
    const retry = tags.includes(`${TAG_PREFIX}${core}`);
    if (released && compareVersions(core, released) < (retry ? 0 : 1)) {
      throw new Error(`${core} must be above the latest release ${released}`);
    }
    return { version: core, core, tag: `${TAG_PREFIX}${core}`, npmTag: 'latest', fromTag: `${TAG_PREFIX}${rc}`, retry };
  }

  throw new Error(`unknown channel ${channel}; use qa, rc or release`);
}

// The newest version a dist-tag should point at: qa and rc follow their own
// builds, latest follows releases. Setting the tag to this, rather than to the
// run's own version, keeps a late or concurrent run from moving it back.
export function highestForChannel(versions, channel) {
  const release = channel === 'latest' || channel === 'release';
  // An allowlist, not a pattern built from the argument.
  if (!release && !PRERELEASE_CHANNELS.includes(channel)) {
    throw new Error(`unknown channel ${channel}; use qa, rc or latest`);
  }
  const matches = (version) => {
    const parsed = parseVersion(version);
    if (!parsed) return false;
    if (release) return !parsed.pre;
    const [name, stamp, ...rest] = parsed.pre.split('.');
    return name === channel && /^\d+$/.test(stamp ?? '') && rest.length === 0;
  };
  return highest(versions.filter(matches));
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

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) throw new Error(`unexpected argument ${argv[i]}`);
    flags[argv[i].slice(2)] = argv[i + 1] ?? '';
  }
  return flags;
}

function gitTags() {
  return execFileSync('git', ['tag', '--list', `${TAG_PREFIX}*`], { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

function main([command, ...rest]) {
  const flags = parseFlags(rest);
  if (command === 'plan') {
    const plan = planRelease({
      channel: flags.channel,
      tags: gitTags(),
      version: flags.version || undefined,
      bump: flags.bump || undefined,
      rcTag: flags['rc-tag'] || undefined,
      timestamp: flags.timestamp || undefined,
      pinned: pinnedVersion(),
    });
    // GITHUB_OUTPUT lines.
    console.log(`version=${plan.version}`);
    console.log(`core=${plan.core}`);
    console.log(`tag=${plan.tag}`);
    console.log(`npm_tag=${plan.npmTag}`);
    console.log(`from_tag=${plan.fromTag}`);
    console.log(`retry=${plan.retry}`);
    return 0;
  }
  if (command === 'highest') {
    const versions = JSON.parse(flags.versions || '[]');
    const list = Array.isArray(versions) ? versions : [versions];
    if (flags.include) list.push(flags.include);
    console.log(highestForChannel(list, flags.channel) ?? '');
    return 0;
  }
  if (command === 'newer') {
    if (!parseVersion(flags.version)) throw new Error(`--version must be a semver, got ${JSON.stringify(flags.version)}`);
    if (!flags.than) return 0;
    if (!parseVersion(flags.than)) throw new Error(`--than must be a semver, got ${JSON.stringify(flags.than)}`);
    return compareVersions(flags.version, flags.than) > 0 ? 0 : 1;
  }
  if (command === 'pinned') {
    const problems = pinProblems(requireCore(flags.version, '--version'));
    for (const problem of problems) console.error(problem);
    return problems.length === 0 ? 0 : 1;
  }
  if (command === 'pin') {
    pinVersion(requireCore(flags.version, '--version'));
    return 0;
  }
  if (command === 'moves-pin') {
    return movesPinForward(requireCore(flags.version, '--version'), pinnedVersion()) ? 0 : 3;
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
