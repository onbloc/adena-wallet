#!/usr/bin/env node
// Bumps a product's version in all of its files.
// Usage: node scripts/bump-version.mjs <product> <patch|minor|major|X.Y.Z>
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
// The first file holds the current version; the others must match it.
const PRODUCTS = {
  // The extension and module move together.
  extension: [
    'package.json',
    'packages/adena-extension/package.json',
    'packages/adena-extension/manifest.json',
    'packages/adena-module/package.json',
  ],
  // The build stamps this version on every npm package.
  mcp: ['packages/mcp/package.json'],
  sdk: ['packages/sdk/package.json'],
  // The store builds read this version (android/app/build.gradle, fastlane/Fastfile).
  mobile: ['packages/adena-mobile/package.json'],
};
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

const fail = message => {
  console.error(message);
  process.exit(1);
};

const parse = version => {
  const match = SEMVER.exec(version);
  return match ? match.slice(1).map(Number) : null;
};

const compare = (a, b) => a.reduce((result, part, i) => result || part - b[i], 0);

const nextVersion = (current, target) => {
  const [major, minor, patch] = parse(current) ?? fail(`current version ${current} is not X.Y.Z`);
  if (target === 'major') return `${major + 1}.0.0`;
  if (target === 'minor') return `${major}.${minor + 1}.0`;
  if (target === 'patch') return `${major}.${minor}.${patch + 1}`;
  const parsed = parse(target) ?? fail(`${target} is not patch, minor, major or X.Y.Z`);
  if (compare(parsed, [major, minor, patch]) <= 0) {
    fail(`${target} is not above the current version ${current}`);
  }
  return target;
};

const [product, target] = process.argv.slice(2);
const FILES = PRODUCTS[product];
if (!FILES || !target) {
  fail(`usage: node scripts/bump-version.mjs <${Object.keys(PRODUCTS).join('|')}> <patch|minor|major|X.Y.Z>`);
}
const current = JSON.parse(readFileSync(resolve(ROOT, FILES[0]), 'utf8')).version;
const next = nextVersion(current, target);

for (const file of FILES) {
  const path = resolve(ROOT, file);
  const source = readFileSync(path, 'utf8');
  const version = JSON.parse(source).version;
  if (version !== current) {
    fail(`${file} is at ${version}, not ${current}`);
  }
  writeFileSync(path, source.replace(`"version": "${current}"`, `"version": "${next}"`));
}

console.log(next);
