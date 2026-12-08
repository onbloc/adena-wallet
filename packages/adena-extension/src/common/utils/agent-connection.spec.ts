import {
  AGENT_HOST_BUSY_EVENT,
  AGENT_HOST_RELOAD_REQUIRED,
} from '@inject/agent-host/agent-host-protocol';

import {
  AGENT_CLIENTS,
  agentClientOf,
  agentHostInstallGuideOf,
  agentSetupCommandOf,
  agentSetupPromptOf,
  AgentSetupState,
  agentSetupStepOf,
  connectionStatusViewOf,
  gnotToUgnot,
  hostBusyText,
  hostErrorText,
  hostProblemOf,
  mcpChannelOfBuildTag,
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
      detail: 'The agent host is not installed for this browser yet.',
    });
  });

  it('does not ask to continue setup while the background is still checking', () => {
    const stale = { connected: false, error: 'Native host has exited.', updatedAt: 0 };

    expect(connectionStatusViewOf(true, 'install_host', stale, true)).toEqual({
      label: 'Checking connection…',
      tone: 'neutral',
    });
    expect(connectionStatusViewOf(true, 'ready', null, true).label).toBe('Connected');
    expect(connectionStatusViewOf(false, 'allow', null, true).label).toBe('Off');
  });

  it('explains a refused host and keeps unknown reasons as they are', () => {
    expect(
      hostErrorText('Access to the specified native messaging host is forbidden.'),
    ).toContain('does not allow this Adena build');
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

describe('hostProblemOf', () => {
  it('tells apart a missing host, a build it refuses and no answer yet', () => {
    expect(hostProblemOf(undefined)).toBe('waiting');
    expect(hostProblemOf('Specified native messaging host not found.')).toBe('not_installed');
    expect(hostProblemOf('Access to the specified native messaging host is forbidden.')).toBe(
      'not_allowed',
    );
    expect(hostProblemOf('Native host has exited.')).toBe('other');
    expect(hostProblemOf('No such native application xyz.onbloc.adena_agent')).toBe('not_installed');
  });
});

describe('mcpChannelOfBuildTag', () => {
  it('maps release, rc and qa build tags to the adena-mcp channel', () => {
    expect(mcpChannelOfBuildTag('v1.22.5')).toBe('latest');
    expect(mcpChannelOfBuildTag('v1.22.4-rc.0')).toBe('rc');
    expect(mcpChannelOfBuildTag('v.1.23.0-feat.adena-mcp-rc.0')).toBe('rc');
    expect(mcpChannelOfBuildTag('v.1.23.0-feat.adena-mcp-qa.2')).toBe('qa');
    expect(mcpChannelOfBuildTag('')).toBe('qa');
  });

  it('reads the channel from adena-wallet/extension tags', () => {
    expect(mcpChannelOfBuildTag('adena-wallet/extension-v1.24.0')).toBe('latest');
    expect(mcpChannelOfBuildTag('adena-wallet/extension-v1.24.0-rc.1')).toBe('rc');
    expect(mcpChannelOfBuildTag('adena-wallet/extension-v1.24.0-qa.sidepanel')).toBe('qa');
    expect(mcpChannelOfBuildTag('adena-wallet/extension-v1.24.0-qa.fix-rc.1')).toBe('qa');
    expect(mcpChannelOfBuildTag('adena-wallet/extension-v1.24.0-other')).toBe('qa');
  });
});

describe('agentHostInstallGuideOf', () => {
  const STORE_ID = 'oefglhbffgfkcpboeackfgdagmlnihnh';
  const LOCAL_ID = 'abcdefghijklmnopabcdefghijklmnop';

  it('uses the release for the store build whatever it was built from', () => {
    expect(
      agentHostInstallGuideOf({ installType: 'normal', extensionId: STORE_ID, firefox: false, buildTag: '' }),
    ).toEqual({ channel: 'latest', extensionId: null });
    expect(
      agentHostInstallGuideOf({
        installType: 'normal',
        extensionId: 'adena-wallet@onbloc.xyz',
        firefox: true,
        buildTag: '',
      }),
    ).toEqual({ channel: 'latest', extensionId: null });
  });

  it('gives other builds the channel of their tag and their own id', () => {
    expect(
      agentHostInstallGuideOf({
        installType: 'development',
        extensionId: LOCAL_ID,
        firefox: false,
        buildTag: 'v1.22.4-rc.0',
      }),
    ).toEqual({ channel: 'rc', extensionId: LOCAL_ID });
    expect(
      agentHostInstallGuideOf({ installType: 'development', extensionId: LOCAL_ID, firefox: false, buildTag: '' }),
    ).toEqual({ channel: 'qa', extensionId: LOCAL_ID });
  });

  it('leaves the id out for a temporary Firefox add-on, which keeps the store id', () => {
    expect(
      agentHostInstallGuideOf({
        installType: 'development',
        extensionId: 'adena-wallet@onbloc.xyz',
        firefox: true,
        buildTag: 'v.1.23.0-feat.adena-mcp-qa.2',
      }),
    ).toEqual({ channel: 'qa', extensionId: null });
  });
});

describe('agentSetupCommandOf', () => {
  const LOCAL_ID = 'abcdefghijklmnopabcdefghijklmnop';

  it('installs from the build\'s channel and allows its id, never from source', () => {
    expect(agentSetupCommandOf({ channel: 'latest', extensionId: null })).toBe(
      'npx -y @adena-wallet/mcp@latest setup',
    );
    expect(agentSetupCommandOf({ channel: 'qa', extensionId: LOCAL_ID }, 'codex')).toBe(
      `npx -y @adena-wallet/mcp@qa setup --extension-id ${LOCAL_ID} --clients codex`,
    );
  });

  it('gives the agent the guide, the channel and the id', () => {
    const prompt = agentSetupPromptOf({ channel: 'rc', extensionId: LOCAL_ID });

    expect(prompt).toContain('npx -y @adena-wallet/mcp@rc guide');
    expect(prompt).toContain(LOCAL_ID);
  });

  it('offers one agent per major model provider', () => {
    expect(AGENT_CLIENTS.map(client => client.id)).toEqual(['claude', 'codex', 'gemini']);
    expect(agentClientOf('codex').vendor).toBe('OpenAI');
  });
});
