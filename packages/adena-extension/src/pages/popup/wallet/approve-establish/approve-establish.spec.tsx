// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: {
    ALREADY_CONNECTED: 'ALREADY_CONNECTED',
    NETWORK_TIMEOUT: 'NETWORK_TIMEOUT',
    UNEXPECTED_ERROR: 'UNEXPECTED_ERROR',
  },
  WalletResponseSuccessType: { CONNECTION_SUCCESS: 'CONNECTION_SUCCESS' },
}));

const mocks = vi.hoisted(() => {
  let resolveHealth: (value: { url: string; healthy: boolean }) => void = () => undefined;
  return {
    establishBy: vi.fn(async () => undefined),
    fetchHealth: vi.fn(
      () =>
        new Promise<{ url: string; healthy: boolean }>((resolve) => {
          resolveHealth = resolve;
        }),
    ),
    resolveHealth: (value: { url: string; healthy: boolean }): void => resolveHealth(value),
  };
});

vi.mock('@common/utils/fetch-utils', () => ({ fetchHealth: mocks.fetchHealth }));
vi.mock('@common/utils/client-utils', async importOriginal => ({
  ...(await importOriginal<typeof import('@common/utils/client-utils')>()),
  createFaviconByHostname: async (): Promise<null> => null,
}));
vi.mock('@components/pages/approve-establish/wallet-connect/wallet-connect', () => ({
  default: ({
    loading,
    onClickConnect,
  }: {
    loading: boolean;
    onClickConnect: () => void;
  }): React.ReactElement | null =>
    loading ? null : <button onClick={onClickConnect}>Connect</button>,
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({
    walletService: { isLocked: async (): Promise<boolean> => false },
    establishService: { isEstablishedBy: async (): Promise<boolean> => false, establishBy: mocks.establishBy },
    establishAtomOneService: {},
    chainRegistry: {},
  }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { id: 'a1' } }),
}));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({ currentNetwork: { chainId: 'test-1' } }),
}));
vi.mock('@hooks/use-network-profile', () => ({
  useNetworkProfile: (): unknown => ({ chainType: 'gno', rpcEndpoints: ['https://rpc.test'] }),
}));
vi.mock('@inject/message', () => ({
  InjectionMessageInstance: {
    success: vi.fn((type: string, data: unknown, key: string) => ({ status: 'success', type, data, key })),
    failure: vi.fn((type: string, data: unknown, key: string) => ({ status: 'failure', type, data, key })),
  },
}));

import {
  setSidePanelApprovalActiveCheck,
  setSidePanelApprovalCloser,
} from '@common/utils/side-panel-approval';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveEstablish from '.';

const renderApproval = (): void => {
  render(
    <MemoryRouter initialEntries={['/approve/wallet/establish?key=k1&hostname=example.com&protocol=https:']}>
      <ApproveEstablish />
    </MemoryRouter>,
  );
};

describe('Approve establish in the side panel', () => {
  let requestActive: boolean;
  const closer = vi.fn();

  beforeEach(() => {
    requestActive = true;
    mocks.establishBy.mockClear();
    closer.mockClear();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveCheck(key => requestActive && key === 'k1');
    setSidePanelApprovalCloser(closer);
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage: vi.fn() } };
  });

  afterEach(() => {
    setSidePanelApprovalActiveCheck(null);
    setSidePanelApprovalCloser(null);
    window.history.replaceState(null, '', '/');
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('stores the connection once the health check passes', async () => {
    renderApproval();
    fireEvent.click(await screen.findByText('Connect'));

    await act(async () => mocks.resolveHealth({ url: 'https://rpc.test', healthy: true }));

    expect(mocks.establishBy).toHaveBeenCalledTimes(1);
  });

  it('does not store the connection when the request ends during the health check', async () => {
    renderApproval();
    fireEvent.click(await screen.findByText('Connect'));

    requestActive = false;
    await act(async () => mocks.resolveHealth({ url: 'https://rpc.test', healthy: true }));

    expect(mocks.establishBy).not.toHaveBeenCalled();
    expect(closer).toHaveBeenCalledWith('k1');
  });
});
