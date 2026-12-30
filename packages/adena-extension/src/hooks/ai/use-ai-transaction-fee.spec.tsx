import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, RenderHookResult, waitFor } from '@testing-library/react';
import React, { ReactElement, ReactNode } from 'react';

import { AiTransactionFeeState, useAiTransactionFee } from './use-ai-transaction-fee';

const OWNER = `g1${'q'.repeat(38)}`;

const mocks = vi.hoisted(() => ({
  simulateTx: vi.fn(),
  transactionService: {
    createDocument: vi.fn(),
    createTransaction: vi.fn(async () => ({ signed: {} })),
  },
}));

vi.mock('@hooks/use-context', () => {
  const adena = {
    transactionService: mocks.transactionService,
    transactionGasService: { simulateTx: mocks.simulateTx },
  };
  const wallet = { wallet: {}, gnoProvider: { getBalance: async (): Promise<number> => 10_000_000 } };
  return { useAdenaContext: (): unknown => adena, useWalletContext: (): unknown => wallet };
});
vi.mock('@hooks/use-current-account', () => {
  const account = { currentAccount: { id: 'a', publicKey: new Uint8Array(33) }, currentAddress: 'g1owner' };
  return { useCurrentAccount: (): unknown => account };
});
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({ currentNetwork: { rpcUrl: 'https://rpc' } }),
}));
vi.mock('@hooks/wallet/transaction-gas/use-get-gas-price', () => ({
  useGetGasPrice: (): unknown => ({ data: 0.001 }),
}));
vi.mock('@hooks/wallet/use-get-account-info', () => ({ useIsInitializedAccount: (): boolean => false }));

const request = {
  chainId: 'onyx-1',
  owner: OWNER,
  messages: [{
    type: '/bank.MsgSend' as const,
    value: { from_address: OWNER, to_address: `g1${'p'.repeat(38)}`, amount: '1ugnot' },
  }],
};
const succeeds = async (): Promise<unknown> => ({ gas_used: 100_000, response_base: { events: [] } });
const fails = async (): Promise<never> => {
  throw new Error('slippage');
};

const render = (): RenderHookResult<AiTransactionFeeState, { enabled: boolean }> => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return renderHook(({ enabled }: { enabled: boolean }) => useAiTransactionFee(request, enabled), {
    initialProps: { enabled: true as boolean },
    wrapper: ({ children }: { children: ReactNode }): ReactElement =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
};

describe('the fee of a proposal', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.simulateTx.mockReset().mockImplementation(succeeds);
    mocks.transactionService.createTransaction.mockClear();
    mocks.transactionService.createDocument.mockImplementation(async () => ({
      msgs: [],
      memo: '',
      account_number: '1',
      sequence: '1',
      fee: { gas: '0', amount: [{ denom: 'ugnot', amount: '0' }] },
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cannot be approved while it is simulated again, and shows a new failure', async () => {
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.fee).not.toBeNull());
    mocks.simulateTx.mockImplementation(fails);
    // The click that refreshes also renders the card again.
    act(() => {
      result.current.refresh();
      rerender({ enabled: true });
    });
    expect(result.current.fee).toBeNull();
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.fee).toBeNull();
  });

  it('does not come back with an earlier result when it is enabled again', async () => {
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.fee).not.toBeNull());
    rerender({ enabled: false });
    mocks.simulateTx.mockImplementation(fails);
    act(() => {
      result.current.refresh();
    });
    rerender({ enabled: true });
    expect(result.current.fee).toBeNull();
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.fee).toBeNull();
  });

  it('signs and simulates nothing more once it is disabled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.fee).not.toBeNull());
    rerender({ enabled: false });
    const signed = mocks.transactionService.createTransaction.mock.calls.length;
    const simulated = mocks.simulateTx.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(mocks.transactionService.createTransaction).toHaveBeenCalledTimes(signed);
    expect(mocks.simulateTx).toHaveBeenCalledTimes(simulated);
    expect(result.current.fee).toBeNull();
  });
});
