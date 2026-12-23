import { DEFAULT_EXPLORER_URL, HTTP_TIMEOUT_MS, REMOTE_RESOURCES, resolveAppEnv } from '../../../src/config/endpoints';

const SERVERS: Record<string, { notificationApiBase: string; relayUrl: string }> = jest.requireActual('../../../src/config/servers.json');
const BUILD_ENV: { appEnv: string } = jest.requireActual('../../../src/config/app-env.json');

describe('endpoints', () => {
  it('uses https endpoints without trailing slashes', () => {
    for (const url of [DEFAULT_EXPLORER_URL, REMOTE_RESOURCES.gnoTokenResourceBase]) {
      expect(url).toMatch(/^https:\/\/.+[^/]$/);
    }
  });

  it('uses a positive http timeout', () => {
    expect(HTTP_TIMEOUT_MS).toBe(15_000);
  });

  it('does not reach the real push/relay servers in tests', () => {
    expect(REMOTE_RESOURCES.notificationApiBase).toBe('');
    expect(REMOTE_RESOURCES.relayUrl).toBe('');
  });
});

describe('resolveAppEnv', () => {
  it('uses the environment CI wrote for an upload', () => {
    expect(resolveAppEnv('dev', false)).toBe('dev');
    expect(resolveAppEnv('prd', true)).toBe('prd');
  });

  it('uses dev in debug builds and prd in release builds when unset', () => {
    expect(resolveAppEnv('', true)).toBe('dev');
    expect(resolveAppEnv('', false)).toBe('prd');
  });

  it('falls back to prd in release builds for an unknown value', () => {
    expect(resolveAppEnv('qa', false)).toBe('prd');
    expect(resolveAppEnv('DEV', false)).toBe('prd');
  });
});

describe('server environments', () => {
  it('keeps app-env.json unset in the repo so only CI picks an upload environment', () => {
    expect(BUILD_ENV).toEqual({ appEnv: '' });
  });

  it('lists exactly dev and prd', () => {
    expect(Object.keys(SERVERS).sort()).toEqual(['dev', 'prd']);
  });

  it('points dev at the dev push and relay servers', () => {
    expect(SERVERS.dev).toEqual({ notificationApiBase: 'https://dev-push.adena.app', relayUrl: 'wss://dev-relay.adena.app' });
  });

  it('points prd at the prd push and relay servers', () => {
    expect(SERVERS.prd).toEqual({ notificationApiBase: 'https://push.adena.app', relayUrl: 'wss://relay.adena.app' });
  });

  it('uses https push and wss relay URLs without trailing slashes, or leaves them empty', () => {
    for (const { notificationApiBase, relayUrl } of Object.values(SERVERS)) {
      expect(notificationApiBase).toMatch(/^$|^https:\/\/.+[^/]$/);
      expect(relayUrl).toMatch(/^$|^wss:\/\/.+[^/]$/);
    }
  });
});
