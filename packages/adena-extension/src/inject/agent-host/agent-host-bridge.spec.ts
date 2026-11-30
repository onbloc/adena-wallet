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
