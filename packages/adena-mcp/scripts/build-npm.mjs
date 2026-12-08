// Builds the npm packages for @adena-wallet/mcp into dist/:
//   dist/mcp               the launcher package
//   dist/mcp-<os>-<arch>   one package per platform with the Go binaries
//
// Usage: node scripts/build-npm.mjs --version 0.1.0 [--platforms darwin-arm64,linux-x64] [--release]
//
// --release signs the macOS binaries with the hardened runtime, which needs
// macOS, and for a release (not a qa or rc build) checks that the plugin
// manifests pin this version.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pinProblems } from './release.mjs';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const moduleDir = path.dirname(scriptsDir);
const launcherDir = path.join(moduleDir, 'launcher');
const repoRoot = path.resolve(moduleDir, '..', '..');
const distDir = path.join(moduleDir, 'dist');

const TARGETS = {
  'darwin-arm64': { goos: 'darwin', goarch: 'arm64', os: 'darwin', cpu: 'arm64' },
  'darwin-x64': { goos: 'darwin', goarch: 'amd64', os: 'darwin', cpu: 'x64' },
  'linux-arm64': { goos: 'linux', goarch: 'arm64', os: 'linux', cpu: 'arm64' },
  'linux-x64': { goos: 'linux', goarch: 'amd64', os: 'linux', cpu: 'x64' },
  'win32-arm64': { goos: 'windows', goarch: 'arm64', os: 'win32', cpu: 'arm64', exe: '.exe' },
  'win32-x64': { goos: 'windows', goarch: 'amd64', os: 'win32', cpu: 'x64', exe: '.exe' },
};

const BINARIES = ['adena-mcp', 'adena-agent-host'];
// The launcher's code, shipped in bin/ of @adena-wallet/mcp.
const LAUNCHER_FILES = ['adena-mcp.js', 'clients.js'];

function parseArgs(argv) {
  const args = { platforms: Object.keys(TARGETS), release: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--release') {
      args.release = true;
      continue;
    }
    const value = argv[(i += 1)];
    if (flag === '--version') args.version = value;
    else if (flag === '--platforms') args.platforms = value.split(',');
    else throw new Error(`unknown flag ${flag}`);
  }
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(args.version ?? '')) {
    throw new Error('--version must be a semver such as 0.1.0');
  }
  for (const platform of args.platforms) {
    if (!TARGETS[platform]) throw new Error(`unknown platform ${platform}`);
  }
  return args;
}

function writeJSON(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

// The hardened runtime keeps other processes of the user from reading the
// session keys through task_for_pid.
function codesign(file) {
  execFileSync('codesign', ['--force', '--sign', '-', '--options', 'runtime', file], {
    stdio: 'inherit',
  });
  execFileSync('codesign', ['--verify', '--strict', file], { stdio: 'inherit' });
}

function checkPluginVersion(version) {
  const problems = pinProblems(version);
  if (problems.length > 0) throw new Error(problems.join('\n'));
}

function goBuild(target, binary, output, version) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'go',
      ['build', '-trimpath', '-ldflags', `-s -w -X main.version=${version}`, '-o', output, `./apps/${binary}/cmd/${binary}`],
      {
        cwd: moduleDir,
        stdio: 'inherit',
        env: { ...process.env, CGO_ENABLED: '0', GOOS: target.goos, GOARCH: target.goarch },
      },
    );
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`go build ${binary} for ${target.goos}/${target.goarch} exited ${code}`))));
  });
}

// Runs the tasks at most limit at a time; the first failure rejects.
async function runLimited(tasks, limit) {
  const queue = [...tasks];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length > 0) await queue.shift()();
  });
  await Promise.all(workers);
}

// Each go build is mostly single-threaded linking, so the binaries are built
// side by side, a few per CPU.
async function buildBinaries(platforms, version, release) {
  const tasks = platforms.flatMap((platform) => {
    const target = TARGETS[platform];
    fs.mkdirSync(path.join(distDir, `mcp-${platform}`, 'bin'), { recursive: true });
    return BINARIES.map((binary) => async () => {
      const output = path.join(distDir, `mcp-${platform}`, 'bin', binary + (target.exe ?? ''));
      await goBuild(target, binary, output, version);
      if (release && target.goos === 'darwin') codesign(output);
    });
  });
  await runLimited(tasks, Math.max(2, os.availableParallelism?.() ?? os.cpus().length));
}

function writePlatformPackage(platform, version, launcher) {
  const target = TARGETS[platform];
  const dir = path.join(distDir, `mcp-${platform}`);

  writeJSON(path.join(dir, 'package.json'), {
    name: `@adena-wallet/mcp-${platform}`,
    version,
    description: `adena-mcp binaries for ${platform}`,
    license: launcher.license,
    repository: launcher.repository,
    os: [target.os],
    cpu: [target.cpu],
    files: ['bin', 'LICENSE'],
  });
  fs.copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(dir, 'LICENSE'));
}

// The workspace package.json holds the metadata; the rest is the launcher's own.
function launcherManifest(version) {
  const pkg = JSON.parse(fs.readFileSync(path.join(moduleDir, 'package.json'), 'utf8'));
  return {
    name: '@adena-wallet/mcp',
    version,
    description: pkg.description,
    license: pkg.license,
    author: pkg.author,
    homepage: pkg.homepage,
    bugs: pkg.bugs,
    repository: pkg.repository,
    keywords: pkg.keywords,
    bin: { 'adena-mcp': 'bin/adena-mcp.js' },
    files: ['bin', 'README.md', 'GUIDE.md', 'LICENSE'],
    engines: { node: '>=18' },
  };
}

function buildLauncher(version, platforms, launcher) {
  const dir = path.join(distDir, 'mcp');
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  for (const file of LAUNCHER_FILES) {
    fs.copyFileSync(path.join(launcherDir, file), path.join(dir, 'bin', file));
  }
  fs.copyFileSync(path.join(launcherDir, 'README.md'), path.join(dir, 'README.md'));
  fs.copyFileSync(path.join(moduleDir, 'docs', 'setup-guide.md'), path.join(dir, 'GUIDE.md'));
  fs.copyFileSync(path.join(repoRoot, 'LICENSE'), path.join(dir, 'LICENSE'));

  writeJSON(path.join(dir, 'package.json'), {
    ...launcher,
    optionalDependencies: Object.fromEntries(
      platforms.map((platform) => [`@adena-wallet/mcp-${platform}`, version]),
    ),
  });
}

const { version, platforms, release } = parseArgs(process.argv.slice(2));
if (release) {
  if (process.platform !== 'darwin') {
    throw new Error('--release signs macOS binaries and must run on macOS');
  }
  // qa and rc builds follow their dist-tag; the plugin pins releases only.
  if (!version.includes('-')) checkPluginVersion(version);
}
const launcher = launcherManifest(version);

fs.rmSync(distDir, { recursive: true, force: true });
await buildBinaries(platforms, version, release);
for (const platform of platforms) {
  writePlatformPackage(platform, version, launcher);
}
buildLauncher(version, platforms, launcher);

console.log(`built @adena-wallet/mcp ${version} for ${platforms.join(', ')} in ${distDir}`);
