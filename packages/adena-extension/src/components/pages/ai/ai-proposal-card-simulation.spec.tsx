import '@testing-library/jest-dom/vitest';

import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { useAiTransactionFee } from '@hooks/ai/use-ai-transaction-fee';
import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import React, { ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiEstimate, AiProposalCard } from './ai-proposal-card';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;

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
vi.mock('@hooks/wallet/use-get-account-info', () => ({ useIsInitializedAccount: (): boolean => true }));

const request = {
  proposalId: 'p',
  chainId: 'onyx-1',
  owner: OWNER,
  expiresAt: Date.now() + 300_000,
  messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount: '2000000ugnot' } }],
} as TransactionRequest;

const succeeds = (gasUsed: number) => async (): Promise<unknown> =>
  ({ gas_used: gasUsed, response_base: { events: [] } });
const fails = async (): Promise<never> => {
  throw new Error('slippage');
};

const Estimate = ({ children }: { children: (estimate: AiEstimate) => ReactElement }): ReactElement => {
  const { refresh: _, ...state } = useAiTransactionFee(request);
  return children({ ...state, usesDevice: false, gnotPrice: null });
};

const card = (): ReactElement => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ThemeProvider theme={theme}>
      <AiProposalCard
        ready
        latest
        request={request}
        display={{ verification: { checkedAt: 0, blockHeight: 1, gasUsed: 1 } }}
        recipients={[{ address: TO, sentCount: 6, complete: true, lookAlike: null }]}
        onSend={async (): Promise<void> => undefined}
        renderEstimate={(_, render): ReactElement => <Estimate>{estimate => render(estimate, () => undefined)}</Estimate>}
        renderReview={(): ReactElement => <></>}
        renderConfirmed={(): null => null}
        renderResult={(): null => null}
        onOpenScanner={vi.fn()}
        onAskAgain={vi.fn()}
        onCheckAgain={async (): Promise<null> => null}
        onEdit={vi.fn()}
      />
    </ThemeProvider>
  </QueryClientProvider>
);

const fee = (): string | null | undefined => screen.getByText('Network fee').parentElement?.textContent;

describe('the simulation badge of a proposal', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.simulateTx.mockReset().mockImplementation(succeeds(100_000));
    mocks.transactionService.createDocument.mockImplementation(async () => ({
      msgs: [],
      memo: '',
      account_number: '1',
      sequence: '1',
      fee: { gas: '0', amount: [{ denom: 'ugnot', amount: '0' }] },
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is green only while the latest simulation of the wallet passed, and keeps the fee', async () => {
    render(card());
    await waitFor(() => expect(screen.getByText('Simulation passed in Adena')).toBeInTheDocument());
    const approved = fee();

    mocks.simulateTx.mockImplementation(fails);
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(screen.queryByText('Simulation passed in Adena')).toBeNull());
    expect(screen.getByText('Checked by the AI service · block 1')).toBeInTheDocument();
    expect(fee()).toBe(approved);

    // A lower estimate than before is a success too, though the fee stays the higher one.
    mocks.simulateTx.mockImplementation(succeeds(90_000));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(screen.getByText('Simulation passed in Adena')).toBeInTheDocument());
    expect(fee()).toBe(approved);
  });
});
