import { isToolbarPanel } from '@common/utils/browser-utils';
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

export const AGENT_HOST_INSTALL_COMMAND = 'npx -y @adena-wallet/mcp install-host';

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
  + 'Close it or turn off AI Agent Connection there, then reload Adena.';

// Turning agents off stops adena-mcp from signing, but approved sessions stay
// valid on chain; the screen says so and links to their revocation.
export const sessionNoticeText = (enabled: boolean, activeSessions: number): string => {
  if (!enabled && activeSessions > 0) {
    const sessions
      = activeSessions === 1
        ? '1 session you approved remains'
        : `${activeSessions} sessions you approved remain`;
    return `Agents are off, but ${sessions} valid on chain until expiry or until you revoke them.`;
  }
  return 'Turning this off disconnects every agent and stops adena-mcp from signing with its '
    + 'sessions, but does not revoke them: approved sessions stay valid on chain until they '
    + 'expire or you revoke them.';
};

export type AgentSetupStep
  = | 'create_wallet'
    | 'allow'
    | 'restart'
    | 'host_busy'
    | 'install_host'
    | 'unlock'
    | 'ready';

export interface AgentSetupState {
  hasWallet: boolean;
  enabled: boolean;
  permitted: boolean;
  locked: boolean;
  status: AgentHostStatus | null;
}

// The first thing still blocking agents, in the order the user resolves it.
// Restarting Adena locks it, so unlocking comes after everything that restarts.
export const agentSetupStepOf = ({
  hasWallet,
  enabled,
  permitted,
  locked,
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
  if (!status?.connected) {
    return 'install_host';
  }
  return locked ? 'unlock' : 'ready';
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
