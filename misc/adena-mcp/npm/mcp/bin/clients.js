'use strict';
// Registers the adena MCP server with the AI clients installed for this user.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER_NAME = 'adena';
const PACKAGE = '@adena-wallet/mcp';

// A qa or rc build follows its npm dist-tag, so a newer one runs on the next
// client start; a release is pinned, so a later publish never runs without the
// user updating on purpose.
function prereleaseChannel(version) {
  const match = /^\d+\.\d+\.\d+-(qa|rc)\./.exec(version ?? '');
  return match ? match[1] : null;
}

function serverCommand(version) {
  const channel = prereleaseChannel(version);
  const pinned = version && version !== '0.0.0' ? `${PACKAGE}@${version}` : PACKAGE;
  const spec = channel ? `${PACKAGE}@${channel}` : pinned;
  // qa and rc re-resolve their dist-tag on every start instead of trusting npm's cache.
  const args = channel ? ['--prefer-online', '-y', spec] : ['-y', spec];
  // Windows clients start commands without a shell, and npx is a .cmd script.
  if (process.platform === 'win32') {
    return { command: 'cmd', args: ['/c', 'npx', ...args] };
  }
  return { command: 'npx', args };
}

function onPath(binary) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  return spawnSync(probe, [binary], { stdio: 'ignore' }).status === 0;
}

function appData() {
  return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
}

// Clients configured through their own CLI. --force removes an existing entry
// first, since these CLIs refuse to add a name twice.
function cliClient(id, name, binary, addArgs, removeArgs, run = spawnSync) {
  const exec = (args) => {
    const result = run(binary, args, { encoding: 'utf8', shell: process.platform === 'win32' });
    return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
  };

  return {
    id,
    name,
    detect: () => onPath(binary),
    register(server, { dryRun, force }) {
      const remove = [...removeArgs, SERVER_NAME];
      const args = [...addArgs, SERVER_NAME, '--', server.command, ...server.args];
      if (dryRun) {
        const steps = force ? [`${binary} ${remove.join(' ')}`, `${binary} ${args.join(' ')}`] : [`${binary} ${args.join(' ')}`];
        return `would run: ${steps.join(' && ')}`;
      }

      const removed = force ? exec(remove) : null;
      const result = exec(args);
      if (result.status === 0) {
        return removed?.status === 0 ? 'replaced' : 'added';
      }
      const reason = result.output || `${binary} exited with ${result.status}`;
      if (removed?.status === 0) {
        // The old entry is gone; say so, and how to put one back.
        throw new Error(
          `removed the existing ${SERVER_NAME} entry but could not add the new one (${reason}); ` +
            `add it by hand: ${binary} ${args.join(' ')}`,
        );
      }
      if (/already exists/i.test(result.output)) {
        if (force) {
          throw new Error(`could not remove the existing ${SERVER_NAME} entry: ${removed.output || 'unknown error'}`);
        }
        return 'already configured (use --force to replace it)';
      }
      throw new Error(reason);
    },
  };
}

// Clients configured through a JSON file. entry builds the server entry and
// key names the object holding servers.
function jsonClient(id, name, file, key, entry) {
  return {
    id,
    name,
    detect: () => fs.existsSync(path.dirname(file)),
    register(server, { dryRun, force }) {
      let config = {};
      if (fs.existsSync(file)) {
        try {
          config = JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {
          // Comments or other edits: leave the file alone.
          throw new Error(`${file} is not plain JSON; add ${JSON.stringify({ [key]: { [SERVER_NAME]: entry(server) } })} by hand`);
        }
      }
      if (typeof config !== 'object' || config === null || Array.isArray(config)) {
        throw new Error(`${file} does not hold a JSON object`);
      }
      const servers = config[key] ?? {};
      if (servers[SERVER_NAME] && !force) {
        return `already configured in ${file} (use --force to replace it)`;
      }
      // A linked or read-only config is managed elsewhere (e.g. Home Manager);
      // replacing it would break that link.
      const manual = `add ${JSON.stringify({ [key]: { [SERVER_NAME]: entry(server) } })} where it is managed`;
      if (isLink(file)) {
        throw new Error(`${file} is a link; ${manual}`);
      }
      if (!writable(file)) {
        throw new Error(`${file} is not writable; ${manual}`);
      }
      if (dryRun) {
        return `would add "${SERVER_NAME}" to ${key} in ${file}`;
      }
      config[key] = { ...servers, [SERVER_NAME]: entry(server) };
      writeJSONAtomic(file, config);
      return `added to ${file}`;
    },
  };
}

function isLink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

function writable(file) {
  const target = fs.existsSync(file) ? file : path.dirname(file);
  try {
    fs.accessSync(target, fs.constants.W_OK);
    return true;
  } catch {
    return !fs.existsSync(target);
  }
}

function writeJSONAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) {
    fs.copyFileSync(file, `${file}.adena-backup`);
  }
  const staging = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(staging, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(staging, file);
}

const stdioEntry = (server) => ({ command: server.command, args: server.args });

function clients() {
  const home = os.homedir();
  const claudeDesktop =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      : path.join(appData(), 'Claude', 'claude_desktop_config.json');

  return [
    cliClient('claude', 'Claude Code', 'claude', ['mcp', 'add', '--scope', 'user'], ['mcp', 'remove', '--scope', 'user']),
    cliClient('codex', 'Codex CLI', 'codex', ['mcp', 'add'], ['mcp', 'remove']),
    jsonClient('cursor', 'Cursor', path.join(home, '.cursor', 'mcp.json'), 'mcpServers', stdioEntry),
    jsonClient('gemini', 'Gemini CLI', path.join(home, '.gemini', 'settings.json'), 'mcpServers', stdioEntry),
    jsonClient('claude-desktop', 'Claude Desktop', claudeDesktop, 'mcpServers', stdioEntry),
    jsonClient(
      'windsurf',
      'Windsurf',
      path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      'mcpServers',
      stdioEntry,
    ),
    jsonClient(
      'opencode',
      'OpenCode',
      path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'opencode.json'),
      'mcp',
      (server) => ({ type: 'local', command: [server.command, ...server.args], enabled: true }),
    ),
  ];
}

// Registers the server with the selected clients, or every detected one, and
// returns one line per client.
function registerClients(version, { only, dryRun, force }) {
  const server = serverCommand(version);
  const all = clients();
  const unknown = (only ?? []).filter((id) => !all.some((client) => client.id === id));
  if (unknown.length > 0) {
    throw new Error(`unknown client ${unknown.join(', ')}; known: ${all.map((c) => c.id).join(', ')}`);
  }

  const lines = [];
  for (const client of all) {
    if (only ? !only.includes(client.id) : !client.detect()) {
      continue;
    }
    try {
      lines.push(`${client.name}: ${client.register(server, { dryRun, force })}`);
    } catch (error) {
      lines.push(`${client.name}: not configured: ${error.message}`);
    }
  }
  if (lines.length === 0) {
    lines.push('No supported AI client was found.');
  }
  lines.push(`Other MCP clients (stdio): ${JSON.stringify({ [SERVER_NAME]: stdioEntry(server) })}`);
  return lines;
}

module.exports = {
  registerClients,
  jsonClient,
  serverCommand,
  prereleaseChannel,
  cliClient,
  clientIds: () => clients().map((c) => c.id),
};
