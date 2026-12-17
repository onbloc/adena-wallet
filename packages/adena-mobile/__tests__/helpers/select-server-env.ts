import { spawnSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const SCRIPT = join(__dirname, '../../scripts/select-server-env.mjs');

export const UNSET = '{\n  "appEnv": ""\n}\n';
export const SERVERS_FULL = {
  dev: { notificationApiBase: 'https://dev-push.example', relayUrl: 'wss://dev-relay.example' },
  prd: { notificationApiBase: 'https://push.example', relayUrl: 'wss://relay.example' },
};

// Runs a copy of the script against a temporary src/config, so the repo's app-env.json is never written.
export const runSelectServerEnv = (ref: string | undefined, servers: unknown = SERVERS_FULL) => {
  const root = mkdtempSync(join(tmpdir(), 'select-server-env-'));

  try {
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'src/config'), { recursive: true });
    copyFileSync(SCRIPT, join(root, 'scripts/select-server-env.mjs'));
    writeFileSync(join(root, 'src/config/servers.json'), JSON.stringify(servers));
    writeFileSync(join(root, 'src/config/app-env.json'), UNSET);
    const result = spawnSync(process.execPath, [join(root, 'scripts/select-server-env.mjs'), ...(ref === undefined ? [] : [ref])], { encoding: 'utf8' });
    const appEnvPath = join(root, 'src/config/app-env.json');

    return { status: result.status, output: result.stdout + result.stderr, appEnv: existsSync(appEnvPath) ? readFileSync(appEnvPath, 'utf8') : '' };
  }
  finally {
    rmSync(root, { recursive: true, force: true });
  }
};
