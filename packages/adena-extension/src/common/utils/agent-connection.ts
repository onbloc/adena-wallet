import { isFirefox, isToolbarPanel } from '@common/utils/browser-utils';
import {
  AGENT_HOST_BUSY_EVENT,
  AGENT_HOST_ENABLED_STORAGE_KEY,
  AGENT_HOST_RECONNECT_MESSAGE,
  AGENT_HOST_RELOAD_REQUIRED,
  AGENT_HOST_STATUS_STORAGE_KEY,
  AGENT_SETUP_RESUME_STORAGE_KEY,
  AgentHostStatus,
} from '@inject/agent-host/agent-host-protocol';
import { isValidMaxSpendLimit } from '@inject/agent-host/agent-host-settings';
import { AGENT_SETUP_PATH } from '@types';
import BigNumber from 'bignumber.js';

export const NATIVE_MESSAGING_PERMISSION: chrome.permissions.Permissions = {
  permissions: ['nativeMessaging'],
};

export const AGENT_HOST_INSTALL_COMMAND = 'npx -y @adena-wallet/mcp@latest install-host';
// The host always allows this id and the Firefox store add-on id.
const STORE_CHROME_EXTENSION_ID = 'oefglhbffgfkcpboeackfgdagmlnihnh';

// The agents the setup page offers, one per major model provider. Other MCP
// clients are covered by misc/adena-mcp/README.md.
export type AgentClientId = 'claude' | 'codex' | 'gemini';

export interface AgentClient {
  id: AgentClientId;
  name: string;
  vendor: string;
  // Adds a locally built adena-mcp, run from misc/adena-mcp, to the agent.
  localAddCommand: string;
}

export const AGENT_CLIENTS: readonly AgentClient[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    localAddCommand: 'claude mcp add adena -- "$PWD/bin/adena-mcp"',
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    localAddCommand: 'codex mcp add adena -- "$PWD/bin/adena-mcp"',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    vendor: 'Google',
    localAddCommand: 'gemini mcp add adena "$PWD/bin/adena-mcp"',
  },
];

export const DEFAULT_AGENT_CLIENT: AgentClientId = 'claude';

export const agentClientOf = (id: AgentClientId): AgentClient =>
  AGENT_CLIENTS.find(client => client.id === id) ?? AGENT_CLIENTS[0];

// Installs the host and adds adena-mcp, pinned to the release, to the agent.
export const agentSetupCommandOf = (client: AgentClientId): string =>
  `npx -y @adena-wallet/mcp@latest setup --clients ${client}`;

export type AgentHostInstallKind = 'store' | 'local' | 'unlisted';

export interface AgentHostInstallGuide {
  kind: AgentHostInstallKind;
  // Firefox builds keep the store add-on id, which the host allows already.
  extensionId: string | null;
}

export interface AgentHostInstallSteps {
  // Installs the host; a development build also adds adena-mcp to the agent.
  install: string[];
  // Adds adena-mcp to the agent.
  addAgent: string[];
}

export const agentHostInstallGuideOf = ({
  installType,
  extensionId,
  firefox,
}: {
  installType?: string;
  extensionId: string;
  firefox: boolean;
}): AgentHostInstallGuide => {
  const ownId = firefox ? null : extensionId;
  if (installType === 'development') {
    return { kind: 'local', extensionId: ownId };
  }
  if (firefox || extensionId === STORE_CHROME_EXTENSION_ID) {
    return { kind: 'store', extensionId: null };
  }
  return { kind: 'unlisted', extensionId: ownId };
};

export const agentHostInstallStepsOf = (
  guide: AgentHostInstallGuide,
  client: AgentClientId,
): AgentHostInstallSteps => {
  const setup = agentSetupCommandOf(client);
  if (guide.kind === 'local') {
    const idFlag = guide.extensionId ? ` -chrome-extension-id ${guide.extensionId}` : '';
    const add = agentClientOf(client).localAddCommand;
    return {
      install: [
        'cd misc/adena-mcp',
        'make build-all',
        `./bin/adena-agent-host install -detect=false${idFlag}`,
        add,
      ],
      addAgent: ['cd misc/adena-mcp', add],
    };
  }
  if (guide.kind === 'unlisted' && guide.extensionId) {
    return {
      install: [
        `npx -y @adena-wallet/mcp@latest extensions add ${guide.extensionId}`,
        AGENT_HOST_INSTALL_COMMAND,
      ],
      addAgent: [setup],
    };
  }
  return { install: [AGENT_HOST_INSTALL_COMMAND], addAgent: [setup] };
};

export const readAgentHostInstallGuide = async (): Promise<AgentHostInstallGuide> => {
  const installType = await chrome.management
    ?.getSelf?.()
    .then(self => self.installType)
    .catch(() => undefined);
  return agentHostInstallGuideOf({
    installType,
    extensionId: chrome.runtime.id,
    firefox: isFirefox(),
  });
};

const UGNOT_DECIMALS = 6;

export const ugnotToGnot = (ugnot: string): string =>
  new BigNumber(ugnot).shiftedBy(-UGNOT_DECIMALS).toFixed();

// Returns null unless the input is a positive GNOT amount with at most 6 decimals.
export const gnotToUgnot = (gnot: string): string | null => {
  const amount = new BigNumber(gnot.trim());
  if (!amount.isFinite() || !amount.isPositive()) {
    return null;
  }
  const ugnot = amount.shiftedBy(UGNOT_DECIMALS);
  if (!ugnot.isInteger()) {
    return null;
  }
  const value = ugnot.toFixed();
  return isValidMaxSpendLimit(value) ? value : null;
};

export const hasNativeMessagingPermission = async (): Promise<boolean> => {
  if (!chrome.permissions?.contains) {
    return false;
  }
  return chrome.permissions.contains(NATIVE_MESSAGING_PERMISSION).catch(() => false);
};

export const readAgentHostSwitch = async (): Promise<boolean> => {
  const stored = await chrome.storage.local.get(AGENT_HOST_ENABLED_STORAGE_KEY);
  return stored?.[AGENT_HOST_ENABLED_STORAGE_KEY] === true;
};

export const readAgentHostStatus = async (): Promise<AgentHostStatus | null> => {
  const stored = await chrome.storage.session.get(AGENT_HOST_STATUS_STORAGE_KEY);
  return (stored?.[AGENT_HOST_STATUS_STORAGE_KEY] as AgentHostStatus | undefined) ?? null;
};

export const hostBusyText = (status: AgentHostStatus): string =>
  `Another browser${status.browser ? ` (${status.browser})` : ''} is already serving AI agents. `
  + 'Close it or turn off AI Agent Connection there.';

// Turning agents off stops adena-mcp from signing, but approved sessions stay
// valid on chain; the screen says so and links to their revocation.
export const sessionNoticeText = (enabled: boolean, activeSessions: number): string => {
  if (!enabled && activeSessions > 0) {
    return activeSessions === 1
      ? 'Agents are off, but 1 approved session stays valid on chain until it expires or you '
      + 'revoke it.'
      : `Agents are off, but ${activeSessions} approved sessions stay valid on chain until they `
        + 'expire or you revoke them.';
  }
  return 'Turning this off does not revoke approved sessions. They stay valid on chain until they '
    + 'expire or you revoke them.';
};

export type AgentSetupStep
  = | 'create_wallet'
    | 'allow'
    | 'restart'
    | 'host_busy'
    | 'install_host'
    | 'ready';

export interface AgentSetupState {
  hasWallet: boolean;
  enabled: boolean;
  permitted: boolean;
  status: AgentHostStatus | null;
}

// The first thing still blocking agents, in the order the user resolves it.
export const agentSetupStepOf = ({
  hasWallet,
  enabled,
  permitted,
  status,
}: AgentSetupState): AgentSetupStep => {
  if (!hasWallet) {
    return 'create_wallet';
  }
  if (!enabled || !permitted) {
    return 'allow';
  }
  if (status?.error === AGENT_HOST_RELOAD_REQUIRED) {
    return 'restart';
  }
  if (status?.error === AGENT_HOST_BUSY_EVENT) {
    return 'host_busy';
  }
  return status?.connected ? 'ready' : 'install_host';
};

// Chrome's reasons for closing a native port, in the user's terms.
export const hostErrorText = (error: string | undefined): string | undefined => {
  if (!error) {
    return undefined;
  }
  if (/not found/i.test(error)) {
    return 'The agent host is not installed yet.';
  }
  if (/forbidden/i.test(error)) {
    return 'The installed agent host does not allow this Adena. Reinstall the host.';
  }
  return error;
};

export interface AgentConnectionStatusView {
  label: string;
  tone: 'success' | 'warning' | 'neutral';
  detail?: string;
}

export const connectionStatusViewOf = (
  enabled: boolean,
  step: AgentSetupStep,
  status: AgentHostStatus | null,
  checking = false,
): AgentConnectionStatusView => {
  if (!enabled) {
    return { label: 'Off', tone: 'neutral' };
  }
  // Until the background confirms, a stored failure may be stale.
  if (checking && step !== 'ready') {
    return { label: 'Checking connection…', tone: 'neutral' };
  }
  switch (step) {
    case 'ready':
      return { label: 'Connected', tone: 'success' };
    case 'restart':
      return {
        label: 'Restart needed',
        tone: 'warning',
        detail: 'Restart Adena to finish turning this on.',
      };
    case 'host_busy':
      return {
        label: 'Used by another browser',
        tone: 'warning',
        detail: status ? hostBusyText(status) : undefined,
      };
    default:
      return {
        label: 'Waiting for the agent host',
        tone: 'warning',
        detail: hostErrorText(status?.error),
      };
  }
};

export const openAgentSetupPage = async (): Promise<void> => {
  await chrome.tabs.create({ url: chrome.runtime.getURL(AGENT_SETUP_PATH) });
  // The toolbar panel stays open over the new tab otherwise.
  if (isToolbarPanel()) {
    window.close();
  }
};

// The background reopens the setup page once Adena is back.
export const restartAdenaForAgentSetup = async (): Promise<void> => {
  await chrome.storage.local.set({ [AGENT_SETUP_RESUME_STORAGE_KEY]: Date.now() });
  chrome.runtime.reload();
};

export const requestAgentHostReconnect = async (): Promise<void> => {
  await chrome.runtime.sendMessage({ type: AGENT_HOST_RECONNECT_MESSAGE }).catch(() => undefined);
};
