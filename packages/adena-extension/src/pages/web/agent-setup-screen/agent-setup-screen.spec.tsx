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

let walletState = { existWallet: true };
let settings: UseAgentConnectionSettingsReturn;

vi.mock('@hooks/use-wallet', () => ({
  useWallet: () => ({ ...walletState, isLoadingExistWallet: false }),
}));
vi.mock('@hooks/certify/use-agent-connection-settings', () => ({
  useAgentConnectionSettings: () => settings,
}));
vi.mock('@hooks/use-link', () => ({
  __esModule: true,
  default: () => ({ openRegister: vi.fn(), openLink: vi.fn() }),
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
  checking: false,
  policy: { ...DEFAULT_AGENT_POLICY },
  maxSpendGnot: '10',
  maxSpendChanged: false,
  maxSpendError: null,
  errorMessage: null,
  enable: vi.fn().mockResolvedValue(true),
  disable: vi.fn(),
  setMasterRequestsAllowed: vi.fn(),
  setVmRunAllowed: vi.fn(),
  changeMaxSpendGnot: vi.fn(),
  saveMaxSpend: vi.fn(),
  ...overrides,
});

const chromeMock = {
  runtime: {
    id: 'oefglhbffgfkcpboeackfgdagmlnihnh',
    reload: vi.fn(),
    sendMessage: vi.fn().mockResolvedValue(undefined),
  },
  management: { getSelf: vi.fn().mockResolvedValue({ installType: 'normal' }) },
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
    walletState = { existWallet: true };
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

  it('says the host is missing, shows the install command and keeps retrying the host', async () => {
    settings = makeSettings({
      connected: false,
      error: 'Specified native messaging host not found.',
      updatedAt: 0,
    });
    renderScreen();

    expect(await screen.findByText('npx -y @adena-wallet/mcp@latest setup')).toBeTruthy();
    expect(screen.getByText(/not installed for this browser/)).toBeTruthy();
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: AGENT_HOST_RECONNECT_MESSAGE,
    });
  });

  it('asks for a wallet first', () => {
    walletState = { existWallet: false };
    settings = makeSettings(null, { enabled: false, switchOn: false, permitted: false });
    renderScreen();

    expect(screen.getByRole('button', { name: 'Create or import a wallet' })).toBeTruthy();
  });

  it('gives a development build its channel and id instead of build commands', async () => {
    const devId = 'abcdefghijklmnopabcdefghijklmnop';
    chromeMock.management.getSelf.mockResolvedValueOnce({ installType: 'development' });
    chromeMock.runtime.id = devId;
    settings = makeSettings({
      connected: false,
      error: 'Access to the specified native messaging host is forbidden.',
      updatedAt: 0,
    });
    renderScreen();

    expect(
      await screen.findByText(`npx -y @adena-wallet/mcp@qa setup --extension-id ${devId}`),
    ).toBeTruthy();
    expect(screen.getByText(/does not allow this Adena build/)).toBeTruthy();
    expect(screen.queryByText(/make build-all/)).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Ask your AI agent' }));
    expect(screen.getByText(/npx -y @adena-wallet\/mcp@qa guide/)).toBeTruthy();
    chromeMock.runtime.id = 'oefglhbffgfkcpboeackfgdagmlnihnh';
  });

  it('shows how to add Adena to the agent the user picks once ready', async () => {
    settings = makeSettings({ connected: true, updatedAt: 0 });
    renderScreen();

    expect(await screen.findByText('npx -y @adena-wallet/mcp@latest setup --clients claude')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Codex/ }));
    expect(screen.getByText('npx -y @adena-wallet/mcp@latest setup --clients codex')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Gemini CLI/ }));
    expect(screen.getByText('npx -y @adena-wallet/mcp@latest setup --clients gemini')).toBeTruthy();
  });

  it('copies the newly picked agent\'s command right after copying another', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    settings = makeSettings({ connected: true, updatedAt: 0 });
    renderScreen();

    fireEvent.mouseDown(await screen.findByText('Copy'));
    expect(writeText).toHaveBeenLastCalledWith('npx -y @adena-wallet/mcp@latest setup --clients claude');

    fireEvent.click(screen.getByRole('radio', { name: /Codex/ }));
    fireEvent.mouseDown(screen.getByText('Copy'));
    expect(writeText).toHaveBeenLastCalledWith('npx -y @adena-wallet/mcp@latest setup --clients codex');
  });

  it('points to the popup settings instead of editing them once ready', () => {
    settings = makeSettings({ connected: true, updatedAt: 0 });
    renderScreen();

    expect(screen.getByText('You\'re all set')).toBeTruthy();
    expect(screen.getByText(/Settings → AI Agent Connection/)).toBeTruthy();
    expect(screen.queryByPlaceholderText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
