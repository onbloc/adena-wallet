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

// The host always allows this id and the Firefox store add-on id.
const STORE_CHROME_EXTENSION_ID = 'oefglhbffgfkcpboeackfgdagmlnihnh';

const MCP_PACKAGE = '@adena-wallet/mcp';

// The user-facing setup guide.
export const AGENT_SETUP_GUIDE_URL = 'https://docs.adena.app/user-guide/ai-agents/set-up';

// The agents the setup page offers, one per major model provider. Other MCP
// clients are covered by the setup guide.
export type AgentClientId = 'claude' | 'codex' | 'gemini';

export interface AgentClient {
  id: AgentClientId;
  name: string;
  vendor: string;
}

export const AGENT_CLIENTS: readonly AgentClient[] = [
  { id: 'claude', name: 'Claude Code', vendor: 'Anthropic' },
  { id: 'codex', name: 'Codex', vendor: 'OpenAI' },
  { id: 'gemini', name: 'Gemini CLI', vendor: 'Google' },
];

export const DEFAULT_AGENT_CLIENT: AgentClientId = 'claude';

export const agentClientOf = (id: AgentClientId): AgentClient =>
  AGENT_CLIENTS.find(client => client.id === id) ?? AGENT_CLIENTS[0];

// The npm dist-tag of adena-mcp that matches this Adena build.
export type AgentMcpChannel = 'latest' | 'rc' | 'qa';

// Builds are made from tags such as adena-wallet/extension-v1.24.0-rc.1 (legacy:
// v1.22.4-rc.0); a build without a tag pairs with the newest qa package.
export const mcpChannelOfBuildTag = (tag: string): AgentMcpChannel => {
  const extension = /^adena-wallet\/extension-v\d+\.\d+\.\d+(?:$|-(qa|rc)\.)/.exec(tag);
  if (extension) {
    return (extension[1] as AgentMcpChannel | undefined) ?? 'latest';
  }
  if (/-rc\./.test(tag)) {
    return 'rc';
  }
  return /^v\.?\d+\.\d+\.\d+$/.test(tag) ? 'latest' : 'qa';
};

export interface AgentHostInstallGuide {
  channel: AgentMcpChannel;
  // The id to allow besides the store build; null for the store build and
  // for Firefox builds, which keep the store add-on id.
  extensionId: string | null;
}

export const agentHostInstallGuideOf = ({
  installType,
  extensionId,
  firefox,
  buildTag,
}: {
  installType?: string;
  extensionId: string;
  firefox: boolean;
  buildTag: string;
}): AgentHostInstallGuide => {
  const storeId = firefox || extensionId === STORE_CHROME_EXTENSION_ID;
  const fromStore = storeId && installType !== 'development';
  return {
    channel: fromStore ? 'latest' : mcpChannelOfBuildTag(buildTag),
    extensionId: storeId ? null : extensionId,
  };
};

export const agentPackageOf = (guide: AgentHostInstallGuide): string =>
  `${MCP_PACKAGE}@${guide.channel}`;

// Installs the host, allows this build's id and adds adena-mcp to the agents
// found, or only to client.
export const agentSetupCommandOf = (
  guide: AgentHostInstallGuide,
  client?: AgentClientId,
): string =>
  `npx -y ${agentPackageOf(guide)} setup`
  + (guide.extensionId ? ` --extension-id ${guide.extensionId}` : '')
  + (client ? ` --clients ${client}` : '');

// What to paste to an AI agent that should do the setup itself.
export const agentSetupPromptOf = (guide: AgentHostInstallGuide): string =>
  [
    'Set up the Adena MCP server on this machine. Read the guide first:',
    `npx -y ${agentPackageOf(guide)} guide`,
    `Channel: ${guide.channel}.`
    + (guide.extensionId
      ? ` My Adena extension id: ${guide.extensionId} (allow it with --extension-id).`
      : ' I use the store build of Adena.'),
    'Then call get_status and tell me what I need to do in Adena.',
  ].join('\n');

export const readAgentHostInstallGuide = async (): Promise<AgentHostInstallGuide> => {
  const installType = await chrome.management
    ?.getSelf?.()
    .then(self => self.installType)
    .catch(() => undefined);
  return agentHostInstallGuideOf({
    installType,
    extensionId: chrome.runtime.id,
    firefox: isFirefox(),
    buildTag: process.env.ADENA_BUILD_TAG ?? '',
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

// Why the agent host is not connected, from Chrome's reason for closing the
// native port.
export type AgentHostProblem = 'waiting' | 'not_installed' | 'not_allowed' | 'other';

export const hostProblemOf = (error: string | undefined): AgentHostProblem => {
  if (!error) {
    return 'waiting';
  }
  // Chrome's wording, then Firefox's.
  if (/not found|no such native application/i.test(error)) {
    return 'not_installed';
  }
  if (/forbidden|does not have permission/i.test(error)) {
    return 'not_allowed';
  }
  return 'other';
};

// Chrome's reasons for closing a native port, in the user's terms.
export const hostErrorText = (error: string | undefined): string | undefined => {
  switch (hostProblemOf(error)) {
    case 'waiting':
      return undefined;
    case 'not_installed':
      return 'The agent host is not installed for this browser yet.';
    case 'not_allowed':
      return 'The agent host is installed but does not allow this Adena build. Allow its extension id '
        + 'from the setup page.';
    default:
      return error;
  }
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
