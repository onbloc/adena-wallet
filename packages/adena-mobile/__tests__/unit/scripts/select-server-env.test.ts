import { runSelectServerEnv, SERVERS_FULL, UNSET } from '../../helpers/select-server-env';

describe('select-server-env', () => {
  it('builds qa tags against the dev servers', () => {
    const result = runSelectServerEnv('refs/tags/adena-wallet/mobile-v1.0.0-qa.relay');

    expect(result.status).toBe(0);
    expect(JSON.parse(result.appEnv)).toEqual({ appEnv: 'dev' });
  });

  it('builds rc tags against the prd servers', () => {
    const result = runSelectServerEnv('refs/tags/adena-wallet/mobile-v1.0.0-rc.1');

    expect(result.status).toBe(0);
    expect(JSON.parse(result.appEnv)).toEqual({ appEnv: 'prd' });
  });

  it('refuses an rc build while a prd server is unset', () => {
    for (const prd of [{ notificationApiBase: '', relayUrl: 'wss://relay.example' }, { notificationApiBase: 'https://push.example', relayUrl: '' }, {}]) {
      const result = runSelectServerEnv('refs/tags/adena-wallet/mobile-v1.0.0-rc.1', { ...SERVERS_FULL, prd });

      expect(result.status).toBe(1);
      expect(result.output).toContain('::error::rc builds use the prd servers');
      expect(result.appEnv).toBe(UNSET);
    }
  });

  it('refuses a qa build while a dev server is unset', () => {
    const result = runSelectServerEnv('refs/tags/adena-wallet/mobile-v1.0.0-qa.1', { ...SERVERS_FULL, dev: { notificationApiBase: 'https://dev-push.example', relayUrl: '' } });

    expect(result.status).toBe(1);
    expect(result.appEnv).toBe(UNSET);
  });

  it('refuses a ref that is not a QA/RC tag', () => {
    const result = runSelectServerEnv('refs/heads/main');

    expect(result.status).toBe(1);
    expect(result.output).toContain('is not a mobile QA/RC tag');
    expect(result.appEnv).toBe(UNSET);
  });
});
