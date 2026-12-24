import '@testing-library/jest-dom/vitest';

import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import theme from '@styles/theme';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React, { ComponentProps, ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiEstimate, AiProposalCard } from './ai-proposal-card';
import { AiApproveButtons } from './ai-transaction-review';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const ROUTER = 'gno.land/r/gnoswap/router';
const GNS = 'gno.land/r/gnoswap/gns.GNS';

const send = (amount: string): TransactionRequest['messages'][number] =>
  ({ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount } });
const swap = (args: string[]): TransactionRequest['messages'][number] => ({
  type: '/vm.m_call',
  value: { caller: OWNER, pkg_path: ROUTER, func: 'SwapRoute', args, send: '', max_deposit: '' },
});
const requestOf = (...messages: TransactionRequest['messages']): TransactionRequest =>
  ({ proposalId: 'p', chainId: 'onyx-1', owner: OWNER, expiresAt: Date.now() + 300_000, messages }) as TransactionRequest;

const estimateOf = (patch: Partial<AiEstimate> = {}): AiEstimate => ({
  fee: { gasWanted: 5, gasFee: 1_000_000, rpcUrl: 'https://rpc' },
  loading: false,
  balance: 10_000_000,
  storageDeposit: 0,
  storageRefund: 0,
  error: null,
  usesDevice: false,
  gnotPrice: null,
  ...patch,
});

const known = { address: TO, sentCount: 6, complete: true, lookAlike: null };

type Props = Partial<ComponentProps<typeof AiProposalCard>> & { estimate?: AiEstimate; refresh?: () => void };

const card = ({ estimate = estimateOf(), refresh = (): void => undefined, ...props }: Props = {}): ReactElement => (
  <ThemeProvider theme={theme}>
    <AiProposalCard
      ready
      latest
      request={requestOf(send('2000000ugnot'))}
      recipients={[known]}
      onSend={async (): Promise<void> => undefined}
      renderEstimate={(run, render): ReactElement => render(run ? estimate : null, refresh)}
      renderReview={({ estimate: shown, ...review }): ReactElement => (
        <AiApproveButtons {...review} fee={shown?.fee ?? null} usesDevice={false} />
      )}
      renderConfirmed={(): null => null}
      renderResult={(): null => null}
      onOpenScanner={vi.fn()}
      onAskAgain={vi.fn()}
      onCheckAgain={async (): Promise<null> => null}
      onEdit={vi.fn()}
      {...props}
    />
  </ThemeProvider>
);

const review = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Review and sign' }));
};

describe('the open proposal card', () => {
  it('keeps the approved fee and balance on screen while it signs', async () => {
    const onSend = vi.fn(async () => new Promise<void>(() => undefined));
    const { rerender } = render(card({ onSend }));
    review();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(onSend).toHaveBeenCalledWith(expect.anything(), { gasWanted: 5, gasFee: 1_000_000, rpcUrl: 'https://rpc' }, expect.anything());
    const later = estimateOf({ fee: { gasWanted: 9, gasFee: 3_000_000, rpcUrl: 'https://rpc' }, balance: 20_000_000 });
    await act(async () => rerender(card({ onSend, estimate: later })));
    expect(screen.getByText('1 GNOT')).toBeInTheDocument();
    expect(screen.getByText('7 GNOT')).toBeInTheDocument();
    expect(screen.queryByText('3 GNOT')).toBeNull();
  });

  it('is estimated only once it is reviewed when it is not the latest one', () => {
    const refresh = vi.fn();
    render(card({ latest: false, refresh }));
    expect(screen.queryByText('Network fee')).toBeNull();
    review();
    expect(screen.getByText('Network fee')).toBeInTheDocument();
    // It drops any result kept from when it was the latest one.
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('reads the balance again when an open card goes on to be signed', () => {
    const refresh = vi.fn();
    render(card({ refresh }));
    review();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows an address in full when another one looks the same shortened', () => {
    render(card({ recipients: [{ ...known, sharesEdges: true }] }));
    expect(screen.getByText(TO)).toBeInTheDocument();
  });

  it('shows every message of a proposal with several', () => {
    render(card({ request: requestOf(send('2000000ugnot'), send('3000000ugnot')) }));
    expect(screen.getByText('Ready to review.')).toBeInTheDocument();
    expect(screen.getByText('2 GNOT')).toBeInTheDocument();
    expect(screen.getByText('3 GNOT')).toBeInTheDocument();
  });

  const display = {
    calls: [{
      app: 'GnoSwap',
      args: [
        { name: 'amountIn', role: 'pay' as const, token: { path: 'ugnot', symbol: 'GNOT', decimals: 6 } },
        { name: 'amountOutMin', role: 'receive_min' as const, token: { path: GNS, symbol: 'FAKE', decimals: 6 } },
      ],
    }],
  };
  const gnotAndGns = (path: string): { symbol: string; decimals: number } =>
    ({ symbol: path === 'ugnot' ? 'GNOT' : 'GNS', decimals: 6 });

  it('names a swap by its signed amounts, with the wallet symbol and use of the realm', () => {
    render(card({
      request: requestOf(swap(['100000000', '47000000'])),
      recipients: [],
      display,
      tokens: gnotAndGns,
      realmUses: () => ({ count: 14, complete: true }),
    }));
    expect(within(screen.getByRole('region', { name: 'Realm' })).getByText(ROUTER)).toBeInTheDocument();
    expect(screen.getByText('GnoSwap · function SwapRoute · used 14 times')).toBeInTheDocument();
    expect(screen.getByText('100 GNOT')).toBeInTheDocument();
    expect(screen.getByText('at least 47 GNS')).toBeInTheDocument();
    expect(screen.queryByText(/FAKE/)).toBeNull();
  });

  it('says base units when the wallet has other decimals for the token', () => {
    render(card({
      request: requestOf(swap(['100000000', '47000000'])),
      recipients: [],
      display,
      tokens: path => (path === 'ugnot' ? { symbol: 'GNOT', decimals: 6 } : { symbol: 'GNS', decimals: 2 }),
    }));
    expect(screen.getByText('at least 47,000,000 base units')).toBeInTheDocument();
  });

  it('shows all arguments when one amount of a swap cannot be read', () => {
    render(card({ request: requestOf(swap(['100000000', 'all'])), recipients: [], display, tokens: gnotAndGns }));
    expect(screen.queryByText('You pay')).toBeNull();
    expect(screen.getByText('amountIn')).toBeInTheDocument();
    expect(screen.getByText('amountOutMin')).toBeInTheDocument();
  });

  // With the badge there is no folded copy of the message on the card.
  const verification = { checkedAt: 0, blockHeight: 1, gasUsed: 1 };
  const unlabelled = {
    verification,
    calls: [{
      app: 'GnoSwap',
      args: [
        { name: 'outputToken', role: null, token: null },
        display.calls[0].args[0],
        display.calls[0].args[1],
        { name: 'deadline', role: null, token: null },
      ],
    }],
  };

  it('shows everything a swap signs once it is reviewed', () => {
    render(card({
      request: requestOf(swap([GNS, '100000000', '47000000', '1799999999'])),
      recipients: [],
      display: unlabelled,
      tokens: gnotAndGns,
    }));
    for (const name of ['outputToken', 'deadline', 'Max deposit']) {
      expect(screen.queryByText(name)).toBeNull();
    }
    expect(screen.queryByText(GNS)).toBeNull();
    review();
    expect(screen.getByText('outputToken')).toBeInTheDocument();
    expect(screen.getByText('1799999999')).toBeInTheDocument();
    expect(screen.getByText('Max deposit')).toBeInTheDocument();
    // The output token argument and the path under the minimum.
    expect(screen.getAllByText(GNS)).toHaveLength(2);
  });

  it('keeps every row for a swap without a signed minimum', () => {
    const calls = [{ app: 'GnoSwap', args: [display.calls[0].args[0], { name: 'amountOutMin', role: null, token: null }] }];
    const request = requestOf(swap(['100000000', '0']));
    render(card({ request, recipients: [], display: { verification, calls }, tokens: gnotAndGns }));
    expect(screen.queryByText('You pay')).toBeNull();
    expect(screen.getByText('amountOutMin')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('names the path of a minimum the wallet cannot scale', () => {
    render(card({ request: requestOf(swap(['100000000', '47000000'])), recipients: [], display }));
    expect(screen.getByText('at least 47,000,000 base units')).toBeInTheDocument();
    expect(screen.getByText(GNS)).toBeInTheDocument();
  });

  it('states the storage deposit once while there is no fee', () => {
    render(card({
      request: { ...requestOf(send('2000000ugnot')), storageDeposit: { grossUgnot: '700' } } as TransactionRequest,
      estimate: estimateOf({ fee: null, storageDeposit: 700 }),
    }));
    expect(screen.queryByText('Storage deposit (estimate)')).toBeNull();
    expect(screen.getByText('Storage deposit')).toBeInTheDocument();
  });

  it('names the token path at review when the call is not shown as a swap', () => {
    const token = { path: GNS, symbol: 'GNS', decimals: 6 };
    const calls = [{ app: 'GnoSwap', args: [{ name: 'amount', role: 'pay' as const, token }] }];
    const request = requestOf(swap(['5000000']));
    render(card({ request, recipients: [], display: { verification, calls }, tokens: gnotAndGns }));
    expect(screen.getByText('5 GNS')).toBeInTheDocument();
    expect(screen.queryByText(GNS)).toBeNull();
    review();
    expect(screen.getByText(GNS)).toBeInTheDocument();
  });

  it.each([
    ['another token', { token: 'gno.land/r/other/gns.GNS', decimals: 6 }],
    ['other decimals', { token: GNS, decimals: 8 }],
  ])('leaves out an estimate with %s than the signed minimum', (_, asset) => {
    render(card({
      request: requestOf(swap(['100000000', '47000000'])),
      recipients: [],
      display: { ...display, estimatedOutput: { ...asset, amount: '48250000' } },
      tokens: gnotAndGns,
    }));
    expect(screen.getByText('at least 47 GNS')).toBeInTheDocument();
    expect(screen.queryByText('est.')).toBeNull();
    // The path says which of the two assets the minimum is in.
    expect(screen.getAllByText(GNS).length).toBeGreaterThan(0);
  });
});
