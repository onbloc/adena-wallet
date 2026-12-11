// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: { NETWORK_TIMEOUT: 'NETWORK_TIMEOUT' },
  WalletResponseRejectType: { ADD_NETWORK_REJECTED: 'ADD_NETWORK_REJECTED' },
  WalletResponseSuccessType: { ADD_NETWORK_SUCCESS: 'ADD_NETWORK_SUCCESS' },
}));

const mocks = vi.hoisted(() => ({
  addNetwork: vi.fn(async (..._args: unknown[]): Promise<void> => undefined),
}));

vi.mock('adena-module', () => ({ isSessionAccount: (): boolean => false }));
vi.mock('@inject/message/session-account-response', () => ({
  createSessionAccountUnsupportedResponse: vi.fn(),
}));
vi.mock('@inject/message', () => ({
  InjectionMessageInstance: { success: vi.fn(() => ({})), failure: vi.fn(() => ({})) },
}));
vi.mock('@components/atoms', () => ({
  CommonFullContentLayout: ({ children }: { children: React.ReactNode }): React.ReactElement => <>{children}</>,
}));
vi.mock('@components/pages/approve-adding-network/approve-adding-network/approve-adding-network', () => ({
  default: ({ approvable, approve }: { approvable: boolean; approve: () => void }): React.ReactElement | null =>
    approvable ? <button onClick={approve}>Approve</button> : null,
}));
vi.mock('@hooks/use-network', () => ({ useNetwork: (): unknown => ({ addNetwork: mocks.addNetwork }) }));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: { id: 'a1' } }),
}));

import { encodeParameter } from '@common/utils/client-utils';
import {
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalCloser,
  setSidePanelApprovalReserver,
} from '@common/utils/side-panel-approval';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router';

import ApproveAddingNetwork from '.';

const renderApproval = (): void => {
  const data = encodeParameter({ key: 'k1', data: { chainId: 'test-2', chainName: 'Test', rpcUrl: 'https://rpc.test' } });
  render(
    <MemoryRouter initialEntries={[`/approve/wallet/network/add?key=k1&hostname=example.com&data=${data}`]}>
      <ApproveAddingNetwork />
    </MemoryRouter>,
  );
};

describe('Approve adding a network in the side panel', () => {
  let accepted: boolean;
  let closer = vi.fn<(requestKey?: string) => void>();

  beforeEach(() => {
    accepted = true;
    mocks.addNetwork.mockClear();
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => 'k1');
    setSidePanelApprovalReserver(async () => accepted);
    closer = vi.fn<(requestKey?: string) => void>();
    setSidePanelApprovalCloser(closer);
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage: vi.fn() } };
  });

  afterEach(() => {
    setSidePanelApprovalActiveKeyReader(null);
    setSidePanelApprovalReserver(null);
    setSidePanelApprovalCloser(null);
    window.history.replaceState(null, '', '/');
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('adds the network once the background reserved the request', async () => {
    renderApproval();
    await act(async () => fireEvent.click(await screen.findByText('Approve')));

    expect(mocks.addNetwork).toHaveBeenCalledTimes(1);
  });

  it('does not add the network when the background already replaced the request', async () => {
    accepted = false;
    renderApproval();
    await act(async () => fireEvent.click(await screen.findByText('Approve')));

    expect(mocks.addNetwork).not.toHaveBeenCalled();
  });

  it('adds the network once when clicked again while the reservation is pending', async () => {
    let answer: (accepted: boolean) => void = () => undefined;
    const reserver = vi.fn(() => new Promise<boolean>((resolve) => {
      answer = resolve;
    }));
    setSidePanelApprovalReserver(reserver);
    renderApproval();
    const button = await screen.findByText('Approve');

    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await act(async () => answer(true));

    expect(reserver).toHaveBeenCalledTimes(1);
    expect(mocks.addNetwork).toHaveBeenCalledTimes(1);
    expect(closer).not.toHaveBeenCalled();
  });
});
