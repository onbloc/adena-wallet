// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: { NETWORK_TIMEOUT: 'NETWORK_TIMEOUT', UNADDED_NETWORK: 'UNADDED_NETWORK' },
  WalletResponseRejectType: { SWITCH_NETWORK_REJECTED: 'SWITCH_NETWORK_REJECTED' },
  WalletResponseSuccessType: { SWITCH_NETWORK_SUCCESS: 'SWITCH_NETWORK_SUCCESS' },
}));

const mocks = vi.hoisted(() => ({
  changeNetwork: vi.fn(async (..._args: unknown[]): Promise<boolean> => true),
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
vi.mock('@components/pages/approve-changing-network/approve-changing-network/approve-changing-network', () => ({
  default: ({ changeable, changeNetwork }: { changeable: boolean; changeNetwork: () => void }): React.ReactElement | null =>
    changeable ? <button onClick={changeNetwork}>Switch</button> : null,
}));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({
    currentNetwork: { networkName: 'Current' },
    networks: [{ id: 'n2', chainId: 'test-2', networkId: 'test-2', networkName: 'Test', deleted: false }],
    changeNetwork: mocks.changeNetwork,
  }),
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({ walletService: { isLocked: async (): Promise<boolean> => false } }),
}));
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

import ApproveChangingNetwork from '.';

const renderApproval = (): void => {
  const data = encodeParameter({ key: 'k1', data: { chainId: 'test-2' } });
  render(
    <MemoryRouter initialEntries={[`/approve/wallet/network/change?key=k1&hostname=example.com&data=${data}`]}>
      <ApproveChangingNetwork />
    </MemoryRouter>,
  );
};

describe('Approve switching the network in the side panel', () => {
  let accepted: boolean;
  let closer = vi.fn<(requestKey?: string) => void>();

  beforeEach(() => {
    accepted = true;
    mocks.changeNetwork.mockClear();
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

  it('switches the network once the background reserved the request', async () => {
    renderApproval();
    await act(async () => fireEvent.click(await screen.findByText('Switch')));

    expect(mocks.changeNetwork).toHaveBeenCalledWith('n2');
  });

  it('does not switch the network when the background already replaced the request', async () => {
    accepted = false;
    renderApproval();
    await act(async () => fireEvent.click(await screen.findByText('Switch')));

    expect(mocks.changeNetwork).not.toHaveBeenCalled();
  });

  it('switches the network once when clicked again while the reservation is pending', async () => {
    let answer: (accepted: boolean) => void = () => undefined;
    const reserver = vi.fn(() => new Promise<boolean>((resolve) => {
      answer = resolve;
    }));
    setSidePanelApprovalReserver(reserver);
    renderApproval();
    const button = await screen.findByText('Switch');

    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await act(async () => answer(true));

    expect(reserver).toHaveBeenCalledTimes(1);
    expect(mocks.changeNetwork).toHaveBeenCalledTimes(1);
    expect(closer).not.toHaveBeenCalled();
  });
});
