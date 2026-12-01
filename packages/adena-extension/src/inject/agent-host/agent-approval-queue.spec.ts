import {
  AGENT_CANCELLED,
  AgentApprovalQueue,
  AgentConnectThrottle,
  AgentRequestRegistry,
  HOST_DISCONNECTED,
  PopupAbandonedError,
} from './agent-approval-queue';
import { AgentHostRequestError } from './agent-host-protocol';

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const codeOf = async (promise: Promise<unknown>): Promise<string | undefined> =>
  promise.then(
    () => undefined,
    error => (error as AgentHostRequestError).code,
  );

describe('AgentApprovalQueue', () => {
  it('runs one task at a time in order', async () => {
    const queue = new AgentApprovalQueue(4);
    const first = deferred();
    const order: string[] = [];

    const a = queue.run(async () => {
      order.push('a:start');
      await first.promise;
      order.push('a:end');
    }, new AbortController().signal);
    const b = queue.run(async () => {
      order.push('b');
    }, new AbortController().signal);

    await Promise.resolve();
    expect(order).toEqual(['a:start']);

    first.resolve();
    await Promise.all([a, b]);
    expect(order).toEqual(['a:start', 'a:end', 'b']);
  });

  it('skips a waiting task that was aborted', async () => {
    const queue = new AgentApprovalQueue(4);
    const first = deferred();
    const task = vi.fn(async () => undefined);
    const controller = new AbortController();

    const a = queue.run(() => first.promise, new AbortController().signal);
    const b = queue.run(task, controller.signal);
    controller.abort();
    first.resolve();

    await a;
    await expect(codeOf(b)).resolves.toBe('cancelled');
    expect(task).not.toHaveBeenCalled();
  });

  it('keeps running after a task fails', async () => {
    const queue = new AgentApprovalQueue(4);
    const failed = queue.run(async () => {
      throw new Error('boom');
    }, new AbortController().signal);
    const next = queue.run(async () => 'ok', new AbortController().signal);

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  it('refuses work beyond its size', async () => {
    const queue = new AgentApprovalQueue(1);
    const first = deferred();
    const a = queue.run(() => first.promise, new AbortController().signal);

    await expect(
      codeOf(queue.run(async () => undefined, new AbortController().signal)),
    ).resolves.toBe('approval_pending');

    first.resolve();
    await a;
  });
});

describe('AgentRequestRegistry', () => {
  // Models a request that is still preparing (wallet checks, gas pricing) when
  // the cancellation arrives, then reaches the approval queue.
  const prepareThenQueue = async (
    registry: AgentRequestRegistry,
    cancelDuringPreparation: () => void,
  ): Promise<{ code: string | undefined; opened: boolean }> => {
    const queue = new AgentApprovalQueue(4);
    const signal = registry.begin('7');
    const preparation = deferred();
    let opened = false;

    const run = (async (): Promise<void> => {
      await preparation.promise;
      await queue.run(async () => {
        opened = true;
      }, signal);
    })();

    cancelDuringPreparation();
    preparation.resolve();

    const code = await codeOf(run);
    registry.end('7', signal);
    return { code, opened };
  };

  it('stops a request cancelled before its popup is queued', async () => {
    const registry = new AgentRequestRegistry();
    const result = await prepareThenQueue(registry, () => registry.cancel('7'));
    expect(result).toEqual({ code: 'cancelled', opened: false });
  });

  it('stops a preparing request when the channel closes', async () => {
    const registry = new AgentRequestRegistry();
    const result = await prepareThenQueue(registry, () => registry.cancelAll());
    expect(result).toEqual({ code: 'cancelled', opened: false });
  });

  it('ignores cancels for other or finished requests', async () => {
    const registry = new AgentRequestRegistry();
    const signal = registry.begin('1');

    registry.cancel('2');
    expect(signal.aborted).toBe(false);

    registry.end('1', signal);
    registry.cancel('1');
    expect(signal.aborted).toBe(false);
  });

  it('replaces a reused id without letting the old request end the new one', () => {
    const registry = new AgentRequestRegistry();
    const first = registry.begin('1');
    const second = registry.begin('1');

    expect(first.aborted).toBe(true);
    registry.end('1', first);
    registry.cancel('1');
    expect(second.aborted).toBe(true);
  });
});

describe('AgentConnectThrottle', () => {
  const rejected = async (): Promise<never> => {
    throw new AgentHostRequestError('rejected', 'no');
  };

  it('pauses only the agent whose popup was declined', async () => {
    const throttle = new AgentConnectThrottle(60_000, () => 0);

    expect(await codeOf(throttle.run('/bin/claude a', '/bin/claude', rejected))).toBe('rejected');
    expect(() => throttle.check('/bin/claude a', '/bin/claude')).toThrow(AgentHostRequestError);
    await expect(throttle.run('/bin/claude b', '/bin/claude', async () => 'ok')).resolves.toBe('ok');
    await expect(throttle.run('/bin/codex a', '/bin/codex', async () => 'ok')).resolves.toBe('ok');
  });

  it('pauses the whole program after repeated declines under new names', async () => {
    let now = 0;
    const throttle = new AgentConnectThrottle(60_000, () => now);

    for (const name of ['a', 'b', 'c']) {
      await throttle.run(`/bin/x ${name}`, '/bin/x', rejected).catch(() => undefined);
      now += 1_000;
    }

    expect(await codeOf(throttle.run('/bin/x d', '/bin/x', async () => undefined))).toBe('connect_cooldown');
    now += 60_000;
    await expect(throttle.run('/bin/x d', '/bin/x', async () => 'ok')).resolves.toBe('ok');
  });

  it('pauses after a rejection, a timeout or a popup the agent abandoned', async () => {
    let now = 0;
    const throttle = new AgentConnectThrottle(60_000, () => now, 100);
    const fail = (error: Error) => async (): Promise<never> => {
      throw error;
    };

    for (const error of [
      new AgentHostRequestError('rejected', 'no'),
      new AgentHostRequestError('approval_timeout', 'late'),
      new PopupAbandonedError(),
    ]) {
      await throttle.run('/bin/agent', '/bin/agent', fail(error)).catch(() => undefined);
      expect(await codeOf(throttle.run('/bin/agent', '/bin/agent', async () => undefined))).toBe('connect_cooldown');
      now += 60_000;
    }

    // A cancel before the popup opened, or another failure, does not pause.
    for (const code of ['cancelled', 'wallet_locked'] as const) {
      await throttle.run('/bin/agent', '/bin/agent', fail(new AgentHostRequestError(code, code))).catch(() => undefined);
      await expect(throttle.run('/bin/agent', '/bin/agent', async () => 'ok')).resolves.toBe('ok');
    }
  });
});

describe('AgentRequestRegistry abort reasons', () => {
  it('tells an agent cancel from a host disconnect', () => {
    const registry = new AgentRequestRegistry();
    const cancelled = registry.begin('a');
    const disconnected = registry.begin('b');

    registry.cancel('a');
    registry.cancelAll();

    expect(cancelled.reason).toBe(AGENT_CANCELLED);
    expect(disconnected.reason).toBe(HOST_DISCONNECTED);
  });
});
