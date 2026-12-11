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

const mockAccount = { id: 'ledger-account' };
const mockParams: { document: unknown; requestData: { key: string; data: Record<string, unknown> } } = {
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
      createTransactionWithLedger: vi.fn(async () => ({ signed: {} })),
      createHash: vi.fn(() => 'hash'),
      sendTransactionByLedger: vi.fn(async () => ({ hash: 'hash' })),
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
vi.mock('@components/molecules', () => ({ ApproveLedgerLoading: (): null => null }));
vi.mock('@inject/message', () => ({
  InjectionMessageInstance: {
    success: vi.fn((type: string, data: unknown, key: string) => ({ status: 'success', type, data, key })),
    failure: vi.fn((type: string, data: unknown, key: string) => ({ status: 'failure', type, data, key })),
  },
}));

import { act, render, waitFor } from '@testing-library/react';
import React from 'react';

import ApproveTransactionLedgerLoading from '.';

describe('Ledger transaction approval', () => {
  const sendMessage = vi.fn(async () => undefined);

  beforeEach(() => {
    mockNavigate.mockReset();
    sendMessage.mockClear();
    mockTransport.close.mockClear();
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };
  });

  afterEach(() => {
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

  // The side panel stays open, so a device left open fails the next approval
  // with "The device is already open".
  it('releases the Ledger device once the approval is done', async () => {
    mockParams.requestData = { key: 'k3', data: {} };
    render(<ApproveTransactionLedgerLoading />);

    await waitFor(() => expect(mockTransport.close).toHaveBeenCalledTimes(1));
  });
});
