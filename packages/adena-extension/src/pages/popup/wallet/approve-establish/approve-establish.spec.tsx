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
    establishBy: vi.fn(async (_accountId: string, chainId: string): Promise<unknown> => ({ chainId })),
    revertEstablish: vi.fn(async (_revert: unknown): Promise<void> => undefined),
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
    establishService: {
      isEstablishedBy: async (): Promise<boolean> => false,
      establishBy: mocks.establishBy,
      revertEstablish: mocks.revertEstablish,
    },
    establishAtomOneService: {},
    chainRegistry: { getChainByChainId: (): unknown => ({ chainGroup: 'gno' }) },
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

import { encodeParameter } from '@common/utils/client-utils';
import {
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalCloser,
} from '@common/utils/side-panel-approval';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveEstablish from '.';

const renderApproval = (chainIds?: string[]): void => {
  const data = chainIds ? `&data=${encodeParameter({ data: { name: 'App', chainIds } })}` : '';
  render(
    <MemoryRouter initialEntries={[`/approve/wallet/establish?key=k1&hostname=example.com&protocol=https:${data}`]}>
      <ApproveEstablish />
    </MemoryRouter>,
  );
};

describe('Approve establish in the side panel', () => {
  let requestActive: boolean;
  const closer = vi.fn();

  beforeEach(() => {
    requestActive = true;
    mocks.establishBy.mockReset().mockImplementation(async (_accountId, chainId) => ({ chainId }));
    mocks.revertEstablish.mockClear();
    closer.mockClear();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => (requestActive ? 'k1' : null));
    setSidePanelApprovalCloser(closer);
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage: vi.fn() } };
  });

  afterEach(() => {
    setSidePanelApprovalActiveKeyReader(null);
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

  it('stops a multi-chain connect and undoes it when the request ends between writes', async () => {
    let finishFirstWrite: () => void = () => undefined;
    mocks.establishBy.mockImplementationOnce(
      (_accountId, chainId) => new Promise((resolve) => {
        finishFirstWrite = (): void => resolve({ chainId });
      }),
    );
    renderApproval(['test-1', 'test-2']);
    fireEvent.click(await screen.findByText('Connect'));
    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(1));

    requestActive = false;
    await act(async () => finishFirstWrite());

    expect(mocks.establishBy).toHaveBeenCalledTimes(1);
    expect(mocks.revertEstablish).toHaveBeenCalledWith({ chainId: 'test-1' });
  });

  it('stores every chain of a multi-chain connect while the request is held', async () => {
    renderApproval(['test-1', 'test-2']);
    fireEvent.click(await screen.findByText('Connect'));

    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(2));
    expect(mocks.revertEstablish).not.toHaveBeenCalled();
  });

  const holdWrite = (nth: number): (() => void) => {
    let finish: () => void = () => undefined;
    let call = 0;
    mocks.establishBy.mockImplementation(async (_accountId, chainId) => {
      call += 1;
      if (call === nth) {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      return { chainId };
    });
    return () => finish();
  };

  it('undoes the connection when the request ends during its only write', async () => {
    const finishWrite = holdWrite(1);
    renderApproval();
    fireEvent.click(await screen.findByText('Connect'));
    await act(async () => mocks.resolveHealth({ url: 'https://rpc.test', healthy: true }));
    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(1));

    requestActive = false;
    await act(async () => finishWrite());

    expect(mocks.revertEstablish).toHaveBeenCalledWith({ chainId: 'test-1' });
  });

  it('undoes a single-chain multi-chain connect when the request ends during the write', async () => {
    const finishWrite = holdWrite(1);
    renderApproval(['test-1']);
    fireEvent.click(await screen.findByText('Connect'));
    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(1));

    requestActive = false;
    await act(async () => finishWrite());

    expect(mocks.revertEstablish).toHaveBeenCalledWith({ chainId: 'test-1' });
  });

  it('undoes every chain in reverse when the request ends during the last write', async () => {
    const finishWrite = holdWrite(2);
    renderApproval(['test-1', 'test-2']);
    fireEvent.click(await screen.findByText('Connect'));
    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(2));

    requestActive = false;
    await act(async () => finishWrite());

    expect(mocks.revertEstablish.mock.calls).toEqual([[{ chainId: 'test-2' }], [{ chainId: 'test-1' }]]);
  });
});
