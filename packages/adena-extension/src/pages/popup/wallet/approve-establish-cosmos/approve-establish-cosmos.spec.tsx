// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: { NETWORK_TIMEOUT: 'NETWORK_TIMEOUT', UNEXPECTED_ERROR: 'UNEXPECTED_ERROR' },
  WalletResponseRejectType: { CONNECTION_REJECTED: 'CONNECTION_REJECTED' },
  WalletResponseType: {},
}));

const mocks = vi.hoisted(() => ({
  establishBy: vi.fn(async (_accountId: string, chainId: string): Promise<unknown> => ({ chainId })),
  revertEstablish: vi.fn(async (_revert: unknown): Promise<void> => undefined),
}));

vi.mock('adena-module', () => ({ isSessionAccount: (): boolean => false }));
vi.mock('@inject/message/session-account-response', () => ({
  createSessionAccountUnsupportedResponse: vi.fn(),
}));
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
  }): React.ReactElement | null => (loading ? null : <button onClick={onClickConnect}>Connect</button>),
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({
    walletService: { isLocked: async (): Promise<boolean> => false },
    establishAtomOneService: { establishBy: mocks.establishBy, revertEstablish: mocks.revertEstablish },
  }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { id: 'a1' } }),
}));

import { encodeParameter } from '@common/utils/client-utils';
import {
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalCloser,
} from '@common/utils/side-panel-approval';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveEstablishCosmos from '.';

const renderApproval = (chainIds: string[]): void => {
  const data = encodeParameter({ data: { chainIds } });
  render(
    <MemoryRouter
      initialEntries={[`/approve/wallet/establish-cosmos?key=k1&hostname=example.com&protocol=https:&data=${data}`]}
    >
      <ApproveEstablishCosmos />
    </MemoryRouter>,
  );
};

describe('Approve Cosmos connect in the side panel', () => {
  let requestActive: boolean;

  beforeEach(() => {
    requestActive = true;
    mocks.establishBy.mockReset().mockImplementation(async (_accountId, chainId) => ({ chainId }));
    mocks.revertEstablish.mockClear();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => (requestActive ? 'k1' : null));
    setSidePanelApprovalCloser(vi.fn());
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage: vi.fn() } };
  });

  afterEach(() => {
    setSidePanelApprovalActiveKeyReader(null);
    setSidePanelApprovalCloser(null);
    window.history.replaceState(null, '', '/');
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('stops and undoes the chains already stored when the request ends during a write', async () => {
    let finishFirstWrite: () => void = () => undefined;
    mocks.establishBy.mockImplementationOnce(
      (_accountId, chainId) => new Promise((resolve) => {
        finishFirstWrite = (): void => resolve({ chainId });
      }),
    );
    renderApproval(['atomone-1', 'atomone-testnet-1']);
    fireEvent.click(await screen.findByText('Connect'));
    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(1));

    requestActive = false;
    await act(async () => finishFirstWrite());

    expect(mocks.establishBy).toHaveBeenCalledTimes(1);
    expect(mocks.revertEstablish).toHaveBeenCalledWith({ chainId: 'atomone-1' });
  });

  it('stores every chain while the request is held', async () => {
    renderApproval(['atomone-1', 'atomone-testnet-1']);
    fireEvent.click(await screen.findByText('Connect'));

    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(2));
    expect(mocks.revertEstablish).not.toHaveBeenCalled();
  });

  it('undoes every chain in reverse when the request ends during the last write', async () => {
    let finishLastWrite: () => void = () => undefined;
    let call = 0;
    mocks.establishBy.mockImplementation(async (_accountId, chainId) => {
      call += 1;
      if (call === 2) {
        await new Promise<void>((resolve) => {
          finishLastWrite = resolve;
        });
      }
      return { chainId };
    });
    renderApproval(['atomone-1', 'atomone-testnet-1']);
    fireEvent.click(await screen.findByText('Connect'));
    await waitFor(() => expect(mocks.establishBy).toHaveBeenCalledTimes(2));

    requestActive = false;
    await act(async () => finishLastWrite());

    expect(mocks.revertEstablish.mock.calls).toEqual([
      [{ chainId: 'atomone-testnet-1' }],
      [{ chainId: 'atomone-1' }],
    ]);
  });
});
