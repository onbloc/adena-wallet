import {
  AGENT_HOST_BUSY_EVENT,
  AGENT_HOST_RELOAD_REQUIRED,
} from '@inject/agent-host/agent-host-protocol';

import {
  AgentSetupState,
  agentSetupStepOf,
  gnotToUgnot,
  hostBusyText,
  sessionNoticeText,
  ugnotToGnot,
} from './agent-connection';

describe('AI Agent Connection notices', () => {
  it('says that turning agents off does not revoke sessions', () => {
    expect(sessionNoticeText(true, 0)).toContain('does not revoke them');
    expect(sessionNoticeText(false, 0)).toContain('does not revoke them');
  });

  it('counts the sessions still valid after agents are turned off', () => {
    expect(sessionNoticeText(false, 1)).toBe(
      'Agents are off, but 1 session you approved remains valid on chain until expiry or until you '
      + 'revoke them.',
    );
    expect(sessionNoticeText(false, 3)).toContain('3 sessions you approved remain valid');
  });

  it('names the browser serving agents', () => {
    expect(hostBusyText({ connected: false, updatedAt: 0, browser: 'Brave Browser' })).toContain(
      '(Brave Browser)',
    );
  });
});

describe('agentSetupStepOf', () => {
  const ready: AgentSetupState = {
    hasWallet: true,
    enabled: true,
    permitted: true,
    locked: false,
    status: { connected: true, updatedAt: 0 },
  };

  it('asks for a wallet before anything else', () => {
    expect(agentSetupStepOf({ ...ready, hasWallet: false, enabled: false })).toBe('create_wallet');
  });

  it('asks to allow the connection until it is on and permitted', () => {
    expect(agentSetupStepOf({ ...ready, enabled: false })).toBe('allow');
    expect(agentSetupStepOf({ ...ready, permitted: false })).toBe('allow');
  });

  it('asks for a restart before unlocking, since a restart locks Adena', () => {
    expect(
      agentSetupStepOf({
        ...ready,
        locked: true,
        status: { connected: false, error: AGENT_HOST_RELOAD_REQUIRED, updatedAt: 0 },
      }),
    ).toBe('restart');
  });

  it('reports another browser serving agents', () => {
    expect(
      agentSetupStepOf({
        ...ready,
        status: { connected: false, error: AGENT_HOST_BUSY_EVENT, updatedAt: 0 },
      }),
    ).toBe('host_busy');
  });

  it('asks to install the host while it is not connected', () => {
    expect(agentSetupStepOf({ ...ready, status: null })).toBe('install_host');
    expect(
      agentSetupStepOf({
        ...ready,
        status: {
          connected: false,
          error: 'Specified native messaging host not found.',
          updatedAt: 0,
        },
      }),
    ).toBe('install_host');
  });

  it('asks to unlock once the host is connected', () => {
    expect(agentSetupStepOf({ ...ready, locked: true })).toBe('unlock');
    expect(agentSetupStepOf(ready)).toBe('ready');
  });
});

describe('GNOT amounts', () => {
  it('converts between GNOT and ugnot', () => {
    expect(ugnotToGnot('10000000')).toBe('10');
    expect(gnotToUgnot('1.5')).toBe('1500000');
  });

  it('rejects amounts that are not positive or have more than 6 decimals', () => {
    for (const value of ['', '0', '-1', 'abc', '0.0000001']) {
      expect(gnotToUgnot(value)).toBeNull();
    }
  });
});
