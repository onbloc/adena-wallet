// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: { TRANSACTION_FAILED: 'TRANSACTION_FAILED' },
  WalletResponseRejectType: { TRANSACTION_REJECTED: 'TRANSACTION_REJECTED' },
  WalletResponseSuccessType: { TRANSACTION_SUCCESS: 'TRANSACTION_SUCCESS' },
}));

const mockTransport = { close: vi.fn(async () => undefined) };
vi.mock('adena-module', () => ({
  AdenaLedgerConnector: {
    openConnected: vi.fn(async () => mockTransport),
    fromTransport: vi.fn(() => ({})),
  },
  isLedgerAccount: (): boolean => true,
  LedgerError: class LedgerError extends Error {},
}));

const mockTx = vi.hoisted(() => ({
  createTransactionWithLedger: vi.fn(async () => ({ signed: {} })),
  sendTransactionByLedger: vi.fn(async (): Promise<unknown> => ({ hash: 'hash' })),
}));

const mockAccount = { id: 'ledger-account' };
const mockParams: { document: unknown; requestData: { key: string; protocol?: string; data: Record<string, unknown> } } = {
  document: { msgs: [] },
  requestData: { key: 'k1', data: {} },
};
const mockNavigate = vi.fn();
vi.mock('@hooks/use-app-navigate', () => ({
  default: (): unknown => ({ params: mockParams, navigate: mockNavigate }),
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({
    transactionService: {
      createTransactionWithLedger: mockTx.createTransactionWithLedger,
      createHash: vi.fn(() => 'hash'),
      sendTransactionByLedger: mockTx.sendTransactionByLedger,
    },
  }),
  useWalletContext: (): unknown => ({ wallet: { accounts: [mockAccount] } }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mockAccount }),
}));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({ currentNetwork: { networkId: 'test' } }),
}));
const mockScreen = vi.hoisted(() => ({
  props: null as null | { broadcasting?: boolean; onClickCancel: () => void },
}));
vi.mock('@components/molecules', () => ({
  ApproveLedgerLoading: (props: { broadcasting?: boolean; onClickCancel: () => void }): null => {
    mockScreen.props = props;
    return null;
  },
}));
vi.mock('@inject/message', () => ({
  InjectionMessageInstance: {
    success: vi.fn((type: string, data: unknown, key: string) => ({ status: 'success', type, data, key })),
    failure: vi.fn((type: string, data: unknown, key: string) => ({ status: 'failure', type, data, key })),
  },
}));

import {
  setSidePanelApprovalActiveKeyReader,
  setSidePanelApprovalCloser,
  setSidePanelApprovalReserver,
} from '@common/utils/side-panel-approval';
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';

import ApproveTransactionLedgerLoading from '.';

describe('Ledger transaction approval', () => {
  const sendMessage = vi.fn(async () => undefined);

  beforeEach(() => {
    mockNavigate.mockReset();
    sendMessage.mockClear();
    mockTransport.close.mockClear();
    mockTx.createTransactionWithLedger.mockReset().mockImplementation(async () => ({ signed: {} }));
    mockTx.sendTransactionByLedger.mockReset().mockImplementation(async () => ({ hash: 'hash' }));
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };
  });

  afterEach(() => {
    setSidePanelApprovalActiveKeyReader(null);
    setSidePanelApprovalCloser(null);
    setSidePanelApprovalReserver(null);
    mockScreen.props = null;
    window.history.replaceState(null, '', '/');
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('shows the result page after signing and leaves the answer to it', async () => {
    mockParams.requestData = { key: 'k1', data: {} };
    render(<ApproveTransactionLedgerLoading />);

    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(mockNavigate).toHaveBeenCalledWith('/approve/wallet/transaction/result', {
      state: { response: expect.objectContaining({ status: 'success', key: 'k1' }) },
      replace: true,
    });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('answers at once when the dApp asked to skip the result', async () => {
    mockParams.requestData = { key: 'k2', data: { isVisibleResult: false } };
    render(<ApproveTransactionLedgerLoading />);

    await waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ status: 'success', key: 'k2' }));
    await act(async () => undefined);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  describe('of an AI proposal', () => {
    const request = { key: 'adena-ai-1', protocol: 'adena-ai:', data: { expiresAt: 1 } };

    it('is recorded after signing and before the broadcast', async () => {
      mockParams.requestData = request;
      sendMessage.mockImplementationOnce(async () => {
        expect(mockTx.createTransactionWithLedger).toHaveBeenCalled();
        expect(mockTx.sendTransactionByLedger).not.toHaveBeenCalled();
        return { accepted: true } as unknown as undefined;
      });
      render(<ApproveTransactionLedgerLoading />);
      await waitFor(() => expect(mockTx.sendTransactionByLedger).toHaveBeenCalled());
      expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ requestKey: 'adena-ai-1', hash: 'hash' }));
    });

    it('is not sent when it expired while the device waited, and shows that', async () => {
      mockParams.requestData = { ...request, key: 'adena-ai-2' };
      sendMessage.mockImplementationOnce(async () => ({ accepted: false }) as unknown as undefined);
      render(<ApproveTransactionLedgerLoading />);
      await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
      expect(mockTx.sendTransactionByLedger).not.toHaveBeenCalled();
      expect(mockNavigate.mock.calls[0][1].state.response).toMatchObject({ status: 'failure', data: { notSent: true } });
    });
  });

  // The side panel stays open, so a device left open fails the next approval
  // with "The device is already open".
  it('releases the Ledger device once the approval is done', async () => {
    mockParams.requestData = { key: 'k3', data: {} };
    render(<ApproveTransactionLedgerLoading />);

    await waitFor(() => expect(mockTransport.close).toHaveBeenCalledTimes(1));
  });

  it('does not broadcast when the side panel request ends while the device signs', async () => {
    mockParams.requestData = { key: 'k4', data: {} };
    let finishSigning: (value: { signed: object }) => void = () => undefined;
    mockTx.createTransactionWithLedger.mockImplementation(
      () => new Promise((resolve) => {
        finishSigning = resolve;
      }),
    );
    window.history.replaceState(null, '', '/sidepanel.html');
    let requestActive = true;
    setSidePanelApprovalActiveKeyReader(() => (requestActive ? 'k4' : null));
    setSidePanelApprovalCloser(vi.fn());
    render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(mockTx.createTransactionWithLedger).toHaveBeenCalled());

    requestActive = false;
    await act(async () => finishSigning({ signed: {} }));

    expect(mockTx.sendTransactionByLedger).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not replace a newer approval when its broadcast settles late', async () => {
    mockParams.requestData = { key: 'k5', data: {} };
    let finishBroadcast: (value: unknown) => void = () => undefined;
    mockTx.sendTransactionByLedger.mockImplementation(
      () => new Promise((resolve) => {
        finishBroadcast = resolve;
      }),
    );
    const { unmount } = render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(mockTx.sendTransactionByLedger).toHaveBeenCalled());

    // A newer approval takes over the panel.
    unmount();
    await act(async () => finishBroadcast({ hash: 'hash' }));

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('does not replace a newer approval that opened before React removed this screen', async () => {
    mockParams.requestData = { key: 'k6', data: {} };
    let finishBroadcast: (value: unknown) => void = () => undefined;
    mockTx.sendTransactionByLedger.mockImplementation(
      () => new Promise((resolve) => {
        finishBroadcast = resolve;
      }),
    );
    window.history.replaceState(null, '', '/sidepanel.html');
    let activeKey: string | null = 'k6';
    setSidePanelApprovalActiveKeyReader(() => activeKey);
    setSidePanelApprovalCloser(vi.fn());
    render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(mockTx.sendTransactionByLedger).toHaveBeenCalled());

    // The panel took a newer request; this screen is still mounted.
    activeKey = 'k7';
    await act(async () => finishBroadcast({ hash: 'hash' }));

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('still shows the result when only the connection dropped during the broadcast', async () => {
    mockParams.requestData = { key: 'k8', data: {} };
    let finishBroadcast: (value: unknown) => void = () => undefined;
    mockTx.sendTransactionByLedger.mockImplementation(
      () => new Promise((resolve) => {
        finishBroadcast = resolve;
      }),
    );
    window.history.replaceState(null, '', '/sidepanel.html');
    let activeKey: string | null = 'k8';
    setSidePanelApprovalActiveKeyReader(() => activeKey);
    setSidePanelApprovalCloser(vi.fn());
    render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(mockTx.sendTransactionByLedger).toHaveBeenCalled());

    activeKey = null;
    await act(async () => finishBroadcast({ hash: 'hash' }));

    expect(mockNavigate).toHaveBeenCalledWith('/approve/wallet/transaction/result', expect.anything());
  });

  it('rejects the request and does not broadcast when cancelled while the device signs', async () => {
    mockParams.requestData = { key: 'k9', data: {} };
    let finishSigning: (value: { signed: object }) => void = () => undefined;
    mockTx.createTransactionWithLedger.mockImplementation(
      () => new Promise((resolve) => {
        finishSigning = resolve;
      }),
    );
    render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(mockTx.createTransactionWithLedger).toHaveBeenCalled());

    act(() => mockScreen.props?.onClickCancel());
    await act(async () => finishSigning({ signed: {} }));

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failure', type: 'TRANSACTION_REJECTED', key: 'k9' }),
    );
    expect(mockTx.sendTransactionByLedger).not.toHaveBeenCalled();
  });

  it('does not broadcast when cancelled while the side panel reservation is pending', async () => {
    mockParams.requestData = { key: 'k10', data: {} };
    window.history.replaceState(null, '', '/sidepanel.html');
    setSidePanelApprovalActiveKeyReader(() => 'k10');
    setSidePanelApprovalCloser(vi.fn());
    let answer: (accepted: boolean) => void = () => undefined;
    const reserver = vi.fn(() => new Promise<boolean>((resolve) => {
      answer = resolve;
    }));
    setSidePanelApprovalReserver(reserver);
    render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(reserver).toHaveBeenCalled());

    act(() => mockScreen.props?.onClickCancel());
    await act(async () => answer(true));

    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failure', type: 'TRANSACTION_REJECTED', key: 'k10' }),
    );
    expect(mockTx.sendTransactionByLedger).not.toHaveBeenCalled();
  });

  it('ignores Cancel once the broadcast started and shows its result', async () => {
    mockParams.requestData = { key: 'k11', data: {} };
    let finishBroadcast: (value: unknown) => void = () => undefined;
    mockTx.sendTransactionByLedger.mockImplementation(
      () => new Promise((resolve) => {
        finishBroadcast = resolve;
      }),
    );
    render(<ApproveTransactionLedgerLoading />);
    await waitFor(() => expect(mockTx.sendTransactionByLedger).toHaveBeenCalled());
    expect(mockScreen.props?.broadcasting).toBe(true);

    act(() => mockScreen.props?.onClickCancel());
    await act(async () => finishBroadcast({ hash: 'hash' }));

    expect(sendMessage).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/approve/wallet/transaction/result', {
      state: { response: expect.objectContaining({ status: 'success', key: 'k11' }) },
      replace: true,
    });
  });
});
