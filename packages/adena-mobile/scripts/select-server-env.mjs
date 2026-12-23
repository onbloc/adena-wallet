#!/usr/bin/env node
// Writes the server environment of a mobile QA/RC tag into src/config/app-env.json: qa uses dev, rc uses prd.
// Usage: node scripts/select-server-env.mjs refs/tags/adena-wallet/mobile-v1.0.0-qa.1
import { readFileSync, writeFileSync } from 'node:fs';

// Same tag rule as scripts/check-mobile-tag.sh; the label follows [Extension] QA/RC Build.
const TAG = /^refs\/tags\/adena-wallet\/mobile-v\d+\.\d+\.\d+-(qa|rc)\.[0-9A-Za-z]([0-9A-Za-z.-]*[0-9A-Za-z])?$/;
const ENV_BY_TYPE = { qa: 'dev', rc: 'prd' };

const fail = (message) => {
  console.error(`::error::${message}`);
  process.exit(1);
};

const ref = process.argv[2] ?? '';
const match = ref.includes('..') ? null : TAG.exec(ref);

if (!match) {
  fail(`${ref || '(empty ref)'} is not a mobile QA/RC tag (adena-wallet/mobile-vX.Y.Z-<qa|rc>.<label>)`);
}

const type = match[1];
const appEnv = ENV_BY_TYPE[type];
const configDir = new URL('../src/config/', import.meta.url);
const servers = JSON.parse(readFileSync(new URL('servers.json', configDir), 'utf8'))[appEnv] ?? {};
const missing = ['notificationApiBase', 'relayUrl'].filter(key => !servers[key]);

if (missing.length > 0) {
  fail(`${type} builds use the ${appEnv} servers, but ${missing.join(', ')} is empty in src/config/servers.json`);
}

writeFileSync(new URL('app-env.json', configDir), `${JSON.stringify({ appEnv }, null, 2)}\n`);
console.log(`${type} build: ${appEnv} servers (${servers.notificationApiBase}, ${servers.relayUrl})`);
