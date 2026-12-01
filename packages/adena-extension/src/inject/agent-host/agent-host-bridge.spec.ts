import {
  hostBusyStatusOf,
  isAgentHostReconnectRequest,
  shouldResumeAgentSetup,
} from './agent-host-bridge';
import { AGENT_HOST_BUSY_EVENT, AGENT_HOST_RECONNECT_MESSAGE } from './agent-host-protocol';

describe('hostBusyStatusOf', () => {
  it('turns host_busy into a disconnected status naming the browser', () => {
    expect(hostBusyStatusOf({ event: 'host_busy', browser: 'Brave Browser' })).toEqual({
      connected: false,
      error: AGENT_HOST_BUSY_EVENT,
      browser: 'Brave Browser',
    });
    expect(hostBusyStatusOf({ event: 'host_busy' })).toEqual({
      connected: false,
      error: AGENT_HOST_BUSY_EVENT,
    });
  });

  it('leaves requests and other messages to the handler', () => {
    for (const message of [
      { id: '1', method: 'ping' },
      { event: 'other' },
      null,
      'host_busy',
    ]) {
      expect(hostBusyStatusOf(message)).toBeNull();
    }
  });
});

describe('shouldResumeAgentSetup', () => {
  it('reopens the setup page only right after a restart it asked for', () => {
    expect(shouldResumeAgentSetup(1_000, 1_000)).toBe(true);
    expect(shouldResumeAgentSetup(1_000, 61_000)).toBe(true);
    expect(shouldResumeAgentSetup(1_000, 61_001)).toBe(false);
    expect(shouldResumeAgentSetup(2_000, 1_000)).toBe(false);
    expect(shouldResumeAgentSetup('1000', 1_000)).toBe(false);
  });
});

describe('isAgentHostReconnectRequest', () => {
  const EXTENSION_ID = 'adena-test-id';
  const message = { type: AGENT_HOST_RECONNECT_MESSAGE };

  beforeEach(() => {
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        id: EXTENSION_ID,
        getURL: (path: string) => `chrome-extension://${EXTENSION_ID}/${path}`,
      },
    };
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('accepts the request from an Adena page', () => {
    expect(
      isAgentHostReconnectRequest(message, {
        id: EXTENSION_ID,
        url: `chrome-extension://${EXTENSION_ID}/agent-setup.html`,
      }),
    ).toBe(true);
  });

  it('refuses content scripts and other extensions', () => {
    expect(
      isAgentHostReconnectRequest(message, { id: EXTENSION_ID, url: 'https://example.com/' }),
    ).toBe(false);
    expect(
      isAgentHostReconnectRequest(message, {
        id: 'other-extension',
        url: `chrome-extension://${EXTENSION_ID}/agent-setup.html`,
      }),
    ).toBe(false);
    expect(isAgentHostReconnectRequest({ type: 'ping' }, { id: EXTENSION_ID })).toBe(false);
  });
});

describe('agent host reconnection', () => {
  type Listener = () => void;
  type MessageListener = (message: unknown) => void;

  let disconnectListeners: Listener[];
  let messageListeners: MessageListener[];
  let sessionSet: ReturnType<typeof vi.fn>;
  let connectNative: ReturnType<typeof vi.fn>;

  const lastStatus = (): { connected: boolean } =>
    sessionSet.mock.calls[sessionSet.mock.calls.length - 1][0].AGENT_HOST_STATUS;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    disconnectListeners = [];
    messageListeners = [];
    sessionSet = vi.fn().mockResolvedValue(undefined);
    connectNative = vi.fn(() => ({
      onMessage: {
        addListener: (listener: MessageListener): void => {
          messageListeners.push(listener);
        },
      },
      onDisconnect: {
        addListener: (listener: Listener): void => {
          disconnectListeners.push(listener);
        },
      },
      postMessage: vi.fn(),
      disconnect: vi.fn(),
    }));
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: { connectNative, lastError: undefined },
      storage: {
        local: { get: vi.fn().mockResolvedValue({ AGENT_HOST_ENABLED: true }) },
        session: { set: sessionSet },
      },
      permissions: { contains: vi.fn().mockResolvedValue(true) },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  const ready = (attempt: number): void => messageListeners[attempt]({ event: 'host_ready' });

  it('reports connected only once the host owns the socket', async () => {
    const { syncAgentHostConnection } = await import('./agent-host-bridge');
    const provider = {} as Parameters<typeof syncAgentHostConnection>[0];

    await syncAgentHostConnection(provider);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sessionSet.mock.calls.some(([value]) => value.AGENT_HOST_STATUS.connected)).toBe(false);

    ready(0);
    expect(lastStatus().connected).toBe(true);
  });

  it('never reports a host waiting on another browser as connected, and backs off', async () => {
    const { syncAgentHostConnection, RECONNECT_DELAYS_MS } = await import('./agent-host-bridge');
    const provider = {} as Parameters<typeof syncAgentHostConnection>[0];

    await syncAgentHostConnection(provider);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      // The host holds the port open while it waits for the socket.
      await vi.advanceTimersByTimeAsync(3_000);
      messageListeners[attempt]({ event: 'host_busy', browser: 'Brave Browser' });
      disconnectListeners[attempt]();
      expect(lastStatus()).toMatchObject({ connected: false, error: 'host_busy' });

      await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[attempt] - 1);
      expect(connectNative).toHaveBeenCalledTimes(attempt + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(connectNative).toHaveBeenCalledTimes(attempt + 2);
    }
    expect(sessionSet.mock.calls.some(([value]) => value.AGENT_HOST_STATUS.connected)).toBe(false);
  });

  it('reconnects on its own after the host goes away', async () => {
    const { syncAgentHostConnection, RECONNECT_DELAYS_MS } = await import('./agent-host-bridge');
    const provider = {} as Parameters<typeof syncAgentHostConnection>[0];

    await syncAgentHostConnection(provider);
    ready(0);
    expect(connectNative).toHaveBeenCalledTimes(1);
    expect(lastStatus().connected).toBe(true);

    // The host exits, e.g. because an earlier one still held the socket.
    disconnectListeners[0]();
    expect(lastStatus().connected).toBe(false);

    await vi.advanceTimersByTimeAsync(RECONNECT_DELAYS_MS[0]);
    expect(connectNative).toHaveBeenCalledTimes(2);

    ready(1);
    expect(lastStatus().connected).toBe(true);
  });

  it('rewrites a stale status when a page asks while the host is connected', async () => {
    const { syncAgentHostConnection } = await import('./agent-host-bridge');
    const provider = {} as Parameters<typeof syncAgentHostConnection>[0];

    await syncAgentHostConnection(provider);
    ready(0);
    sessionSet.mockClear();

    await syncAgentHostConnection(provider);
    expect(connectNative).toHaveBeenCalledTimes(1);
    expect(lastStatus().connected).toBe(true);
  });

  it('backs off between attempts', async () => {
    const { reconnectDelayOf, RECONNECT_DELAYS_MS } = await import('./agent-host-bridge');

    expect(reconnectDelayOf(0)).toBe(RECONNECT_DELAYS_MS[0]);
    expect(reconnectDelayOf(100)).toBe(RECONNECT_DELAYS_MS[RECONNECT_DELAYS_MS.length - 1]);
  });
});
