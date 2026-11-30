import {
  AGENT_HOST_BUSY_EVENT,
  AGENT_HOST_RELOAD_REQUIRED,
} from '@inject/agent-host/agent-host-protocol';

import {
  AgentSetupState,
  agentSetupStepOf,
  connectionStatusViewOf,
  gnotToUgnot,
  hostBusyText,
  hostErrorText,
  sessionNoticeText,
  ugnotToGnot,
} from './agent-connection';

describe('AI Agent Connection notices', () => {
  it('says that turning agents off does not revoke sessions', () => {
    expect(sessionNoticeText(true, 0)).toContain('does not revoke approved sessions');
    expect(sessionNoticeText(false, 0)).toContain('does not revoke approved sessions');
  });

  it('counts the sessions still valid after agents are turned off', () => {
    expect(sessionNoticeText(false, 1)).toBe(
      'Agents are off, but 1 approved session stays valid on chain until it expires or you revoke it.',
    );
    expect(sessionNoticeText(false, 3)).toBe(
      'Agents are off, but 3 approved sessions stay valid on chain until they expire or you revoke '
      + 'them.',
    );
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
    status: { connected: true, updatedAt: 0 },
  };

  it('asks for a wallet before anything else', () => {
    expect(agentSetupStepOf({ ...ready, hasWallet: false, enabled: false })).toBe('create_wallet');
  });

  it('asks to allow the connection until it is on and permitted', () => {
    expect(agentSetupStepOf({ ...ready, enabled: false })).toBe('allow');
    expect(agentSetupStepOf({ ...ready, permitted: false })).toBe('allow');
  });

  it('asks for a restart when the worker lacks connectNative', () => {
    expect(
      agentSetupStepOf({
        ...ready,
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

  it('is ready once the host is connected', () => {
    expect(agentSetupStepOf(ready)).toBe('ready');
  });
});

describe('connectionStatusViewOf', () => {
  it('labels each state of the connection', () => {
    expect(connectionStatusViewOf(false, 'allow', null)).toEqual({ label: 'Off', tone: 'neutral' });
    expect(connectionStatusViewOf(true, 'ready', null).label).toBe('Connected');
    expect(connectionStatusViewOf(true, 'restart', null).label).toBe('Restart needed');
    expect(
      connectionStatusViewOf(true, 'host_busy', {
        connected: false,
        error: AGENT_HOST_BUSY_EVENT,
        browser: 'Brave Browser',
        updatedAt: 0,
      }).detail,
    ).toContain('(Brave Browser)');
    expect(
      connectionStatusViewOf(true, 'install_host', {
        connected: false,
        error: 'Specified native messaging host not found.',
        updatedAt: 0,
      }),
    ).toEqual({
      label: 'Waiting for the agent host',
      tone: 'warning',
      detail: 'The agent host is not installed yet.',
    });
  });

  it('explains a refused host and keeps unknown reasons as they are', () => {
    expect(
      hostErrorText('Access to the specified native messaging host is forbidden.'),
    ).toContain('Reinstall the host');
    expect(hostErrorText('Native host has exited.')).toBe('Native host has exited.');
    expect(hostErrorText(undefined)).toBeUndefined();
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
