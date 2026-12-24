// Stub out `@adena-wallet/sdk` to avoid loading @web3auth's native crypto,
// which fails under jsdom's Uint8Array.
vi.mock('@adena-wallet/sdk', () => ({
  WalletResponseFailureType: {},
  WalletResponseRejectType: {},
  WalletResponseSuccessType: {},
  WalletMessageInfo: {},
}));

const mockOpenConnected = vi.fn();
vi.mock('adena-module', () => ({
  AdenaLedgerConnector: {
    openConnected: (): unknown => mockOpenConnected(),
    fromTransport: vi.fn(),
  },
  isLedgerAccount: (): boolean => true,
  LedgerError: class LedgerError extends Error {},
  // The test message is one the device accepts.
  validateLedgerArbitraryMessage: (): null => null,
}));

const mockAccount = { id: 'ledger-account' };
const mockRequestData = { key: 'k1', data: {} };
const mockParams = {
  chainId: 'cosmoshub-4',
  signer: 'cosmos1signer',
  data: 'aGk=',
  origin: 'https://example.com',
  purpose: 'auth/SignIn',
  signDoc: { chain_id: 'cosmoshub-4' },
  responseKey: 'k1',
  document: { msgs: [] },
  requestData: mockRequestData,
};

vi.mock('@hooks/use-app-navigate', () => ({
  default: (): unknown => ({ params: mockParams, navigate: vi.fn() }),
}));
vi.mock('react-router', () => ({
  useLocation: (): unknown => ({ state: mockParams }),
}));
const mockTransactionService = {
  createTransactionWithLedger: vi.fn(),
  createHash: vi.fn(() => 'hash'),
  sendTransactionByLedger: vi.fn(),
};
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({ transactionService: mockTransactionService }),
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
  InjectionMessageInstance: { success: vi.fn(), failure: vi.fn() },
}));

import { act, render } from '@testing-library/react';
import React from 'react';

import ApproveSignArbitraryLedgerLoading from './approve-sign-arbitrary-ledger-loading';
import ApproveSignCosmosLedgerLoading from './approve-sign-cosmos-ledger-loading';
import ApproveSignLedgerLoading from './approve-sign-ledger-loading';
import ApproveSignTransactionLedgerLoading from './approve-sign-transaction-ledger-loading';
import ApproveTransactionLedgerLoading from './approve-transaction-ledger-loading';

const screens: [string, React.FC][] = [
  ['sign arbitrary', ApproveSignArbitraryLedgerLoading],
  ['sign Cosmos Amino', ApproveSignCosmosLedgerLoading],
  ['sign', ApproveSignLedgerLoading],
  ['sign transaction', ApproveSignTransactionLedgerLoading],
  ['transaction', ApproveTransactionLedgerLoading],
];

const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe.each(screens)('%s Ledger loading screen', (_, Screen) => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockOpenConnected.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries the device while it is shown', async () => {
    mockOpenConnected.mockResolvedValue(null);
    render(<Screen />);
    await flush();
    expect(mockOpenConnected).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(mockOpenConnected).toHaveBeenCalledTimes(2);
  });

  it('retries a device that is still busy with an earlier prompt', async () => {
    mockOpenConnected.mockRejectedValueOnce(new Error('The device is already open.')).mockResolvedValue(null);
    render(<Screen />);
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(mockOpenConnected).toHaveBeenCalledTimes(2);
  });

  it('cancels a scheduled retry once the screen is replaced', async () => {
    mockOpenConnected.mockResolvedValue(null);
    const { unmount } = render(<Screen />);
    await flush();

    unmount();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(mockOpenConnected).toHaveBeenCalledTimes(1);
  });

  it('does not retry when a pending device lookup returns after the screen was replaced', async () => {
    let resolveLookup: (value: null) => void = () => undefined;
    mockOpenConnected.mockReturnValue(
      new Promise<null>((resolve) => {
        resolveLookup = resolve;
      }),
    );
    const { unmount } = render(<Screen />);
    await flush();

    unmount();
    resolveLookup(null);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(mockOpenConnected).toHaveBeenCalledTimes(1);
  });
});

describe('transaction Ledger loading screen broadcast', () => {
  let resolveSigning: (value: { signed: string }) => void = () => undefined;

  beforeEach(() => {
    mockOpenConnected.mockReset();
    mockOpenConnected.mockResolvedValue({ close: vi.fn(async () => undefined) });
    mockTransactionService.sendTransactionByLedger.mockReset();
    mockTransactionService.sendTransactionByLedger.mockResolvedValue({ hash: 'hash' });
    mockTransactionService.createTransactionWithLedger.mockReset();
    mockTransactionService.createTransactionWithLedger.mockReturnValue(
      new Promise<{ signed: string }>((resolve) => {
        resolveSigning = resolve;
      }),
    );
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage: vi.fn() } };
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('broadcasts once the device signs while the approval is shown', async () => {
    render(<ApproveTransactionLedgerLoading />);
    await flush();
    expect(mockTransactionService.createTransactionWithLedger).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSigning({ signed: 'signed-tx' });
    });

    expect(mockTransactionService.sendTransactionByLedger).toHaveBeenCalledTimes(1);
  });

  it('does not broadcast when signing finishes after the approval was replaced', async () => {
    const { unmount } = render(<ApproveTransactionLedgerLoading />);
    await flush();
    expect(mockTransactionService.createTransactionWithLedger).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      resolveSigning({ signed: 'signed-tx' });
    });

    expect(mockTransactionService.sendTransactionByLedger).not.toHaveBeenCalled();
  });
});
