import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { cliClient, jsonClient, prereleaseChannel, serverCommand } = require('../mcp/bin/clients.js');

const specOf = (version) => serverCommand(version).args.at(-1);

test('pins a release and follows the dist-tag for qa and rc builds', () => {
  assert.equal(specOf('0.2.0'), '@adena-wallet/mcp@0.2.0');
  assert.equal(specOf('0.2.0-qa.1796117400'), '@adena-wallet/mcp@qa');
  assert.equal(specOf('0.2.0-rc.1796117400'), '@adena-wallet/mcp@rc');
  assert.equal(specOf('0.0.0'), '@adena-wallet/mcp');
  assert.equal(prereleaseChannel('0.2.0-beta.1'), null);
  assert.ok(serverCommand('0.2.0-qa.1796117400').args.includes('--prefer-online'));
  assert.ok(!serverCommand('0.2.0').args.includes('--prefer-online'));
});

// A fake CLI that remembers the registered entry like claude/codex do.
function fakeCli() {
  const calls = [];
  let registered = false;
  const run = (_binary, args) => {
    calls.push(args.join(' '));
    if (args[1] === 'remove') {
      const had = registered;
      registered = false;
      return { status: had ? 0 : 1, stdout: '', stderr: had ? '' : 'not found' };
    }
    if (registered) return { status: 1, stdout: '', stderr: 'MCP server adena already exists' };
    registered = true;
    return { status: 0, stdout: '', stderr: '' };
  };
  return { calls, run };
}

test('a CLI client replaces an existing entry only with --force', () => {
  const cli = fakeCli();
  const client = cliClient('claude', 'Claude Code', 'claude', ['mcp', 'add'], ['mcp', 'remove'], cli.run);
  const server = serverCommand('0.2.0');

  assert.equal(client.register(server, { force: false }), 'added');
  assert.match(client.register(server, { force: false }), /already configured \(use --force/);
  assert.equal(client.register(server, { force: true }), 'replaced');
  assert.equal(cli.calls.at(-2), 'mcp remove adena');

  const fresh = fakeCli();
  const other = cliClient('codex', 'Codex CLI', 'codex', ['mcp', 'add'], ['mcp', 'remove'], fresh.run);
  assert.equal(other.register(server, { force: true }), 'added');
});

test('a dry run shows the remove step for --force', () => {
  const client = cliClient('claude', 'Claude Code', 'claude', ['mcp', 'add'], ['mcp', 'remove'], () => {
    throw new Error('must not run');
  });
  assert.match(client.register(serverCommand('0.2.0'), { dryRun: true, force: true }), /claude mcp remove adena && claude mcp add/);
});

test('--force reports a removed entry it could not add back', () => {
  const calls = [];
  const run = (_binary, args) => {
    calls.push(args[1]);
    return args[1] === 'remove' ? { status: 0, stdout: '', stderr: '' } : { status: 1, stdout: '', stderr: 'boom' };
  };
  const client = cliClient('claude', 'Claude Code', 'claude', ['mcp', 'add'], ['mcp', 'remove'], run);
  assert.throws(() => client.register(serverCommand('0.2.0'), { force: true }), /removed the existing adena entry but could not add the new one \(boom\); add it by hand: claude mcp add adena/);
});

test('--force reports a remove that failed', () => {
  const run = (_binary, args) =>
    args[1] === 'remove'
      ? { status: 1, stdout: '', stderr: 'permission denied' }
      : { status: 1, stdout: '', stderr: 'MCP server adena already exists' };
  const client = cliClient('claude', 'Claude Code', 'claude', ['mcp', 'add'], ['mcp', 'remove'], run);
  assert.throws(() => client.register(serverCommand('0.2.0'), { force: true }), /could not remove the existing adena entry: permission denied/);
});

test('a JSON client leaves a linked config alone', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adena-clients-'));
  const managed = path.join(dir, 'managed.json');
  const file = path.join(dir, 'mcp.json');
  fs.writeFileSync(managed, '{}\n');
  fs.symlinkSync(managed, file);

  const client = jsonClient('x', 'X', file, 'mcpServers', (server) => server);
  assert.throws(() => client.register(serverCommand('0.2.0'), { dryRun: false, force: false }), /is a link/);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.equal(fs.readFileSync(managed, 'utf8'), '{}\n');
  fs.rmSync(dir, { recursive: true });
});
