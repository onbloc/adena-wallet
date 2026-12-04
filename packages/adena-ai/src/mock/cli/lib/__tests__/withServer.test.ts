import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

it.each([false, true])('keeps the local server alive until the client exits (second interrupt: %s)', async (secondInterrupt) => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-server-'));
  const script = (name: string, content: string) => {
    const path = join(dir, name);
    writeFileSync(path, content, { mode: 0o700 });
    return path;
  };
  script('curl', '#!/bin/sh\ntest -f "$TEST_SERVER_PID"\n');
  script('llama-server', `#!/bin/sh
trap 'exit 0' TERM
printf '%s' "$$" > "$TEST_SERVER_PID"
while :; do sleep 0.05; done
`);
  const client = script('client.cjs', `
const { readFileSync } = require('node:fs');
const server = Number(readFileSync(process.env.TEST_SERVER_PID, 'utf8'));
process.once('SIGINT', () => {
  console.log('STOP_REQUESTED');
  process.stdin.once('data', () => {
    process.kill(server, 0);
    console.log('REPORT: current run completed');
    process.exit(0);
  });
});
process.stdin.resume();
console.log('RUN_STARTED');
`);
  const child = spawn('/bin/sh', [resolve('src/mock/cli/with-server.sh'), process.execPath, client], {
    detached: true,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TEST_SERVER_PID: join(dir, 'server.pid'), LOG: join(dir, 'server.log') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  let stderr = '';
  let interrupted = false;
  let killed = false;
  // A watchdog bounds real OS-signal failures; synchronization uses child output, not sleeps.
  const watchdog = AbortSignal.timeout(8000);
  const killGroup = () => {
    try { process.kill(-child.pid!, 'SIGKILL'); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  };
  watchdog.addEventListener('abort', killGroup, { once: true });
  try {
    const result = Promise.withResolvers<{ code: number | null; signal: NodeJS.Signals | null }>();
    child.once('error', result.reject);
    child.once('close', (code, signal) => result.resolve({ code, signal }));
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
      if (!interrupted && output.includes('RUN_STARTED')) {
        interrupted = true;
        process.kill(-child.pid!, 'SIGINT');
      }
      if (!killed && output.includes('STOP_REQUESTED')) {
        killed = true;
        if (secondInterrupt) process.kill(-child.pid!, 'SIGINT');
        else child.stdin.write('finish\n');
      }
    });
    const exit = await result.promise;
    expect(stderr).not.toContain('exited:');
    expect(output).toContain('STOP_REQUESTED');
    expect(exit).toEqual({ code: secondInterrupt ? 130 : 0, signal: null });
    if (secondInterrupt) expect(output).not.toContain('REPORT:');
    else expect(output).toContain('REPORT: current run completed');
  } finally {
    watchdog.removeEventListener('abort', killGroup);
    killGroup();
    rmSync(dir, { recursive: true, force: true });
  }
}, 10_000);
