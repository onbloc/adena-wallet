// Version planning shared by the npm products (adena-mcp, the SDK).
//
//   node scripts/release/versions.mjs plan --product sdk --channel qa|rc|release [--rc-tag TAG] [--timestamp N]
//     qa and rc build the version in the product's package.json
//   node scripts/release/versions.mjs highest --channel qa|rc|latest --versions '<json array>' [--include X]
//     prints the newest published version of a channel, for its dist-tag
//   node scripts/release/versions.mjs newer --version A --than B   exits 0 if A is above B (or B is empty)
//
// Tags are <prefix><version>. qa and rc versions are X.Y.Z-qa.<unix seconds>
// and X.Y.Z-rc.<unix seconds>; a release is the core of an rc.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// adena-mcp plans through its own release.mjs, which adds the plugin pin check.
export const PRODUCTS = {
  mcp: { tagPrefix: 'adena-wallet/mcp-v', versionFile: 'packages/mcp/package.json' },
  sdk: { tagPrefix: 'adena-wallet/sdk-v', versionFile: 'packages/sdk/package.json' },
};

const PRERELEASE_CHANNELS = ['qa', 'rc'];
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

// Ten digits until 2286, so builds also sort as plain numbers.
export function unixTimestamp(date = new Date()) {
  return String(Math.floor(date.getTime() / 1000));
}

const versionsOf = (tags, tagPrefix) =>
  tags.filter((tag) => tag.startsWith(tagPrefix)).map((tag) => tag.slice(tagPrefix.length)).filter(parseVersion);

const highest = (versions) => versions.sort(compareVersions).at(-1) ?? null;

export const latestRelease = (tags, tagPrefix) => highest(versionsOf(tags, tagPrefix).filter((v) => !parseVersion(v).pre));

// Channel builds carry exactly one stamp, X.Y.Z-rc.<n> or X.Y.Z-qa.<n>, so a
// tag such as X.Y.Z-rc.1-qa.x is neither.
const RC_PRERELEASE = /^rc\.[1-9]\d*$/;

export const latestRc = (tags, tagPrefix) =>
  highest(versionsOf(tags, tagPrefix).filter((v) => RC_PRERELEASE.test(parseVersion(v).pre)));

export function requireCore(version, name) {
  const parsed = parseVersion(version);
  if (!parsed || parsed.pre) throw new Error(`${name} must be X.Y.Z, got ${JSON.stringify(version)}`);
  return version;
}

function isRunVersion(version, channel, timestamp) {
  const parsed = parseVersion(version);
  return Boolean(parsed) && parsed.pre === `${channel}.${timestamp}`;
}

// Decides the version, tag and npm dist-tag for a run. qa and rc build next,
// the version in package.json, stamped with the run's timestamp. next must be
// above the latest release, so npm and its users treat the build as newer;
// once it is released, the next cycle starts with a bump.
export function planRelease({ tagPrefix, channel, tags, next, rcTag, timestamp = unixTimestamp() }) {
  const released = latestRelease(tags, tagPrefix);

  if (channel === 'qa' || channel === 'rc') {
    if (!/^\d+$/.test(timestamp)) throw new Error(`timestamp must be digits, got ${JSON.stringify(timestamp)}`);
    // A run tags its version before uploading anything, so a re-run of the
    // same run finds it and finishes that version, as long as it is still
    // above the latest release; otherwise it plans a new one above it.
    const reserved = highest(
      versionsOf(tags, tagPrefix).filter(
        (v) => isRunVersion(v, channel, timestamp) && (!released || compareVersions(v, released) > 0),
      ),
    );
    if (reserved) {
      const core = parseVersion(reserved).core.join('.');
      return { version: reserved, core, tag: `${tagPrefix}${reserved}`, npmTag: channel, fromTag: '', retry: true };
    }
    const core = requireCore(next, 'the package.json version');
    if (released && compareVersions(core, released) <= 0) {
      throw new Error(`${core} is not above the latest release ${released}; bump the version first`);
    }
    const full = `${core}-${channel}.${timestamp}`;
    return { version: full, core, tag: `${tagPrefix}${full}`, npmTag: channel, fromTag: '', retry: false };
  }

  if (channel === 'release') {
    // Named explicitly, so a re-run releases the same rc even if a newer one
    // was published meanwhile.
    if (!rcTag) {
      const newest = latestRc(tags, tagPrefix);
      throw new Error(`rc_tag is required${newest ? `; the newest rc tag is ${tagPrefix}${newest} (check it is on npm)` : '; there is no rc yet'}`);
    }
    const rc = rcTag.startsWith(tagPrefix) ? rcTag.slice(tagPrefix.length) : rcTag;
    if (!RC_PRERELEASE.test(parseVersion(rc)?.pre ?? '')) {
      throw new Error(`${rcTag} is not an rc tag`);
    }
    if (!tags.includes(`${tagPrefix}${rc}`)) throw new Error(`tag ${tagPrefix}${rc} does not exist`);
    const core = parseVersion(rc).core.join('.');
    // latest must never move back to an older version. The latest release
    // itself passes only as a retry, which the workflow accepts when its tag
    // is on the rc's commit.
    const retry = tags.includes(`${tagPrefix}${core}`);
    if (released && compareVersions(core, released) < (retry ? 0 : 1)) {
      throw new Error(`${core} must be above the latest release ${released}`);
    }
    return { version: core, core, tag: `${tagPrefix}${core}`, npmTag: 'latest', fromTag: `${tagPrefix}${rc}`, retry };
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

export function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) throw new Error(`unexpected argument ${argv[i]}`);
    flags[argv[i].slice(2)] = argv[i + 1] ?? '';
  }
  return flags;
}

export function gitTags(tagPrefix) {
  return execFileSync('git', ['tag', '--list', `${tagPrefix}*`], { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

// GITHUB_OUTPUT lines.
export function printPlan(plan) {
  console.log(`version=${plan.version}`);
  console.log(`core=${plan.core}`);
  console.log(`tag=${plan.tag}`);
  console.log(`npm_tag=${plan.npmTag}`);
  console.log(`from_tag=${plan.fromTag}`);
  console.log(`retry=${plan.retry}`);
}

// Commands shared with adena-mcp's release.mjs; returns undefined for others.
export function sharedCommand(command, flags) {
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
  return undefined;
}

function main([command, ...rest]) {
  const flags = parseFlags(rest);
  if (command === 'plan') {
    const product = PRODUCTS[flags.product];
    if (!product || flags.product === 'mcp') {
      throw new Error(`unknown product ${flags.product}; use sdk (adena-mcp plans with packages/mcp/scripts/release.mjs)`);
    }
    printPlan(
      planRelease({
        tagPrefix: product.tagPrefix,
        channel: flags.channel,
        tags: gitTags(product.tagPrefix),
        next: JSON.parse(fs.readFileSync(path.join(repoRoot, product.versionFile), 'utf8')).version,
        rcTag: flags['rc-tag'] || undefined,
        timestamp: flags.timestamp || undefined,
      }),
    );
    return 0;
  }
  const code = sharedCommand(command, flags);
  if (code !== undefined) return code;
  throw new Error('usage: versions.mjs plan|highest|newer [flags]');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
