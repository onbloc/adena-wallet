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
}));

const mockAccount = { id: 'ledger-account' };
const mockRequestData = { key: 'k1', data: {} };
const mockParams = {
  chainId: 'cosmoshub-4',
  signer: 'cosmos1signer',
  data: 'aGk=',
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
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({ transactionService: {} }),
  useWalletContext: (): unknown => ({ wallet: { accounts: [mockAccount] } }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mockAccount }),
}));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({ currentNetwork: { networkId: 'test' } }),
}));
vi.mock('@components/molecules', () => ({ ApproveLedgerLoading: (): null => null }));
vi.mock('@inject/message', () => ({ InjectionMessageInstance: {} }));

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
