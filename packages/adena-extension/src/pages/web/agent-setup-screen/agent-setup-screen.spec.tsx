import type { UseAgentConnectionSettingsReturn } from '@hooks/certify/use-agent-connection-settings';
import {
  AGENT_HOST_RECONNECT_MESSAGE,
  AGENT_HOST_RELOAD_REQUIRED,
  AGENT_SETUP_RESUME_STORAGE_KEY,
  AgentHostStatus,
} from '@inject/agent-host/agent-host-protocol';
import { DEFAULT_AGENT_POLICY } from '@inject/agent-host/agent-host-settings';
import theme from '@styles/theme';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import AgentSetupScreen from './index';

let walletState = { existWallet: true, lockedWallet: false };
let settings: UseAgentConnectionSettingsReturn;

vi.mock('@hooks/use-wallet', () => ({
  useWallet: () => ({ ...walletState, isLoadingExistWallet: false, isLoadingLockedWallet: false }),
}));
vi.mock('@hooks/certify/use-agent-connection-settings', () => ({
  useAgentConnectionSettings: () => settings,
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: () => ({ walletService: { equalsPassword: vi.fn(), updatePassword: vi.fn() } }),
  useWalletContext: () => ({ initWallet: vi.fn() }),
}));
vi.mock('@hooks/use-link', () => ({
  __esModule: true,
  default: () => ({ openRegister: vi.fn() }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const makeSettings = (
  status: AgentHostStatus | null,
  overrides: Partial<UseAgentConnectionSettingsReturn> = {},
): UseAgentConnectionSettingsReturn => ({
  loaded: true,
  enabled: true,
  switchOn: true,
  permitted: true,
  status,
  policyUnlocked: true,
  policy: { ...DEFAULT_AGENT_POLICY },
  maxSpendGnot: '10',
  maxSpendChanged: false,
  maxSpendError: null,
  errorMessage: null,
  enable: vi.fn().mockResolvedValue(true),
  disable: vi.fn(),
  reloadPolicy: vi.fn().mockResolvedValue(undefined),
  setMasterRequestsAllowed: vi.fn(),
  setVmRunAllowed: vi.fn(),
  changeMaxSpendGnot: vi.fn(),
  saveMaxSpend: vi.fn(),
  ...overrides,
});

const chromeMock = {
  runtime: { reload: vi.fn(), sendMessage: vi.fn().mockResolvedValue(undefined) },
  storage: {
    local: { set: vi.fn().mockResolvedValue(undefined) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
};

const renderScreen = (): void => {
  render(
    <ThemeProvider theme={theme}>
      <AgentSetupScreen />
    </ThemeProvider>,
  );
};

describe('AgentSetupScreen', () => {
  beforeEach(() => {
    walletState = { existWallet: true, lockedWallet: false };
    (globalThis as unknown as { chrome: unknown }).chrome = chromeMock;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('asks for the permission from the page', () => {
    settings = makeSettings(null, { enabled: false, switchOn: false, permitted: false });
    renderScreen();

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(settings.enable).toHaveBeenCalled();
  });

  it('restarts Adena and asks to reopen the page afterwards', async () => {
    settings = makeSettings({ connected: false, error: AGENT_HOST_RELOAD_REQUIRED, updatedAt: 0 });
    renderScreen();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Restart Adena' }));
    });

    expect(chromeMock.storage.local.set).toHaveBeenCalledWith({
      [AGENT_SETUP_RESUME_STORAGE_KEY]: expect.any(Number),
    });
    expect(chromeMock.runtime.reload).toHaveBeenCalled();
  });

  it('shows the install command and keeps retrying the host', () => {
    settings = makeSettings({
      connected: false,
      error: 'Specified native messaging host not found.',
      updatedAt: 0,
    });
    renderScreen();

    expect(screen.getByText('npx -y @adena-wallet/mcp install-host')).toBeTruthy();
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: AGENT_HOST_RECONNECT_MESSAGE,
    });
  });

  it('asks to unlock once the host is connected', () => {
    walletState = { existWallet: true, lockedWallet: true };
    settings = makeSettings({ connected: true, updatedAt: 0 });
    renderScreen();

    expect(screen.getByPlaceholderText('Password')).toBeTruthy();
    expect(screen.queryByText('Choose what agents may do')).toBeNull();
  });

  it('shows the agent policy when everything is ready', () => {
    settings = makeSettings({ connected: true, updatedAt: 0 });
    renderScreen();

    expect(screen.getByText('Choose what agents may do')).toBeTruthy();
    expect(screen.getByText('Connect your AI agent')).toBeTruthy();
  });
});
