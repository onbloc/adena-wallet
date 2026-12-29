import '@testing-library/jest-dom/vitest';

import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, toActivityItems } from '@common/ai/ai-activity';
import { checkRecipients, RecipientHistory } from '@common/ai/recipient-check';
import { ROUTER_ADDRESS } from '@common/ai/schedule-swap';
import theme from '@styles/theme';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TransactionInfo } from '@types';
import React, { ComponentProps, ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiEstimate, AiProposalCard } from './ai-proposal-card';
import { AiApproveButtons } from './ai-transaction-review';

const OWNER = `g1${'q'.repeat(38)}`;
const TO = `g1${'p'.repeat(38)}`;
const ROUTER = 'gno.land/r/gnoswap/router';
const AMM = 'gno.land/r/gnoswap/amm';
const UNKNOWN = 'gno.land/r/demo/amm';
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const FOO = 'gno.land/r/demo/foo.FOO';

const send = (amount: string): TransactionRequest['messages'][number] =>
  ({ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: TO, amount } });
const swap = (args: string[], coins = '100000000ugnot'): TransactionRequest['messages'][number] => ({
  type: '/vm.m_call',
  value: { caller: OWNER, pkg_path: AMM, func: 'SwapRoute', args, send: coins, max_deposit: '' },
});
const callMessage = (path: string, func: string, args: string[]): TransactionRequest['messages'][number] => ({
  type: '/vm.m_call',
  value: { caller: OWNER, pkg_path: path, func, args, send: '', max_deposit: '' },
});
const routerSwap = (amountIn = '100000000', min = '47000000'): TransactionRequest['messages'][number] =>
  callMessage(ROUTER, 'ExactInSwapRoute', [FOO, GNS, amountIn, 'route', '100', min, '1799999999', '']);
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
  simulationPassed: true,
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

  it.each([
    ['a send', send('2000000ugnot'), ['Network fee', 'Balance after']],
    ['a call', swap([GNS, '100000000', '47000000']), ['Network fee', 'Storage deposit', 'Storage deposit refund']],
  ])('has every fee row of %s before the estimate ends', (_, message, rows) => {
    const shown = (): string[] => ['Network fee', 'Storage deposit', 'Storage deposit refund', 'Balance after']
      .filter(name => screen.queryByText(name));
    const request = requestOf(message);
    const { rerender } = render(card({ request, estimate: estimateOf({ fee: null, balance: null, loading: true }) }));
    expect(shown()).toEqual(rows);
    expect(screen.getAllByText('Calculating...')).toHaveLength(rows.length);
    rerender(card({ request, estimate: estimateOf({ storageDeposit: message.type === '/vm.m_call' ? 700_000 : 0 }) }));
    expect(shown()).toEqual(rows);
    expect(screen.queryByText('Calculating...')).toBeNull();
    rerender(card({ request, estimate: estimateOf({ fee: null, balance: null, error: 'It would fail.' }) }));
    expect(shown()).toEqual(rows);
    expect(screen.getAllByText('-')).toHaveLength(rows.length);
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

  const unnamed = (name: string): { name: string; role: null; token: null } => ({ name, role: null, token: null });
  const paid = { name: 'amountIn', role: 'pay' as const, token: { path: FOO, symbol: 'FAKE', decimals: 6 } };
  const least = { name: 'amountOutMin', role: 'receive_min' as const, token: { path: GNS, symbol: 'FAKE', decimals: 6 } };
  const display = {
    calls: [{
      app: 'Somebody',
      args: [
        unnamed('inputToken'), unnamed('outputToken'), paid, unnamed('routeArr'), unnamed('quoteArr'), least,
        unnamed('deadline'), unnamed('referrer'),
      ],
    }],
  };
  // The same amounts for a known realm that is not the router: names and tokens, no words for a swap.
  const amm = {
    calls: [{
      app: 'GnoSwap',
      args: [
        unnamed('outputToken'),
        { name: 'amountIn', role: 'pay' as const, token: { path: 'ugnot', symbol: 'GNOT', decimals: 6 } },
        { name: 'amountOutMin', role: 'receive_min' as const, token: { path: GNS, symbol: 'FAKE', decimals: 6 } },
      ],
    }],
  };
  const wallet = (path: string): { symbol: string; decimals: number } =>
    ({ symbol: path === 'ugnot' ? 'GNOT' : path === FOO ? 'FOO' : 'GNS', decimals: 6 });

  it('names a swap by its signed amounts, with the wallet symbol, app and use of the realm', () => {
    render(card({
      request: requestOf(routerSwap()),
      recipients: [],
      display,
      tokens: wallet,
      realmUses: () => ({ count: 14, complete: true }),
    }));
    const realm = within(screen.getByRole('region', { name: 'Realm' }));
    expect(realm.getByText(ROUTER)).toBeInTheDocument();
    expect(realm.getByText('Known to Adena')).toBeInTheDocument();
    expect(screen.getByText('GnoSwap · function ExactInSwapRoute · used 14 times')).toBeInTheDocument();
    expect(screen.getByText('You pay').parentElement).toHaveTextContent('100 FOO');
    expect(screen.getByText('at least 47 GNS')).toBeInTheDocument();
    expect(screen.queryByText(/FAKE|Somebody/)).toBeNull();
  });

  it('says base units when the wallet has other decimals for the token', () => {
    render(card({
      request: requestOf(routerSwap()),
      recipients: [],
      display,
      tokens: path => (path === FOO ? { symbol: 'FOO', decimals: 6 } : { symbol: 'GNS', decimals: 2 }),
    }));
    expect(screen.getByText('at least 47,000,000 base units')).toBeInTheDocument();
  });

  it('shows all arguments when one amount of a swap cannot be read', () => {
    render(card({ request: requestOf(routerSwap('100000000', 'all')), recipients: [], display, tokens: wallet }));
    expect(screen.queryByText('You pay')).toBeNull();
    expect(screen.getByText('amountIn')).toBeInTheDocument();
    expect(screen.getByText('amountOutMin')).toBeInTheDocument();
  });

  const verification = { checkedAt: 0, blockHeight: 1, gasUsed: 1 };

  it('shows everything a swap signs once it is reviewed', () => {
    render(card({ request: requestOf(routerSwap()), recipients: [], display: { ...display, verification }, tokens: wallet }));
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
    const calls = [{ app: 'GnoSwap', args: [paid, unnamed('amountOutMin')] }];
    const request = requestOf(swap(['100000000', '0']));
    render(card({ request, recipients: [], display: { verification, calls }, tokens: wallet }));
    expect(screen.queryByText('You pay')).toBeNull();
    expect(screen.getByText('amountOutMin')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('reads no token amount in the number of an NFT approval', () => {
    const NFT = 'gno.land/r/gnoswap/gnft';
    const item = { path: `${NFT}.GNFT`, symbol: 'GNFT', decimals: 0 };
    const calls = [{ app: null, args: [unnamed('spender'), { name: 'tokenID', role: null, token: item }] }];
    render(card({ request: requestOf(callMessage(NFT, 'Approve', [ROUTER_ADDRESS, '7'])), recipients: [], display: { calls } }));
    expect(screen.getByText('tokenID').parentElement?.textContent).toBe('tokenID7');
    expect(screen.getByRole('note')).toHaveTextContent(/can take what is approved here later/);
  });

  it('names the path of a minimum the wallet cannot scale', () => {
    render(card({ request: requestOf(routerSwap()), recipients: [], display }));
    expect(screen.getByText('You receive').parentElement).toHaveTextContent(`at least 47,000,000 base units${GNS}`);
  });

  it('states the storage deposit once while there is no fee', () => {
    render(card({
      request: { ...requestOf(send('2000000ugnot')), storageDeposit: { grossUgnot: '700' } } as TransactionRequest,
      estimate: estimateOf({ fee: null, storageDeposit: 700 }),
    }));
    expect(screen.queryByText('Storage deposit (estimate)')).toBeNull();
    expect(screen.getByText('Storage deposit')).toBeInTheDocument();
  });

  it('keeps the storage deposit of the service when the wallet reads none', () => {
    const request = { ...requestOf(swap([GNS, '1', '1'])), storageDeposit: { grossUgnot: '700000' } } as TransactionRequest;
    render(card({ request }));
    expect(screen.getByText('Storage deposit (estimate)').parentElement).toHaveTextContent('0.7 GNOT');
    expect(screen.queryByText('Storage deposit')).toBeNull();
  });

  it('names the token path at review when the call is not shown as a swap', () => {
    const token = { path: GNS, symbol: 'GNS', decimals: 6 };
    const calls = [{ app: 'GnoSwap', args: [unnamed('token'), { name: 'amount', role: 'pay' as const, token }] }];
    const request = requestOf(swap([GNS, '5000000'], ''));
    render(card({ request, recipients: [], display: { verification, calls }, tokens: wallet }));
    expect(screen.getByText('5 GNS')).toBeInTheDocument();
    expect(screen.getAllByText(GNS)).toHaveLength(1);
    review();
    expect(screen.getAllByText(GNS)).toHaveLength(2);
  });

  it.each([
    ['another token', { token: 'gno.land/r/other/gns.GNS', decimals: 6 }],
    ['other decimals', { token: GNS, decimals: 8 }],
  ])('leaves out an estimate with %s than the signed minimum', (_, asset) => {
    render(card({
      request: requestOf(routerSwap()),
      recipients: [],
      display: { ...display, estimatedOutput: { ...asset, amount: '48250000' } },
      tokens: wallet,
    }));
    expect(screen.getByText('at least 47 GNS')).toBeInTheDocument();
    expect(screen.queryByText('est.')).toBeNull();
    // The path says which of the two assets the minimum is in.
    expect(screen.getAllByText(GNS).length).toBeGreaterThan(0);
  });

  it.each([
    ['GNOT that is not attached', swap([GNS, '100000000', '47000000'], '1ugnot'), '100000000', '47 GNS'],
    ['a token that no argument names', swap(['gno.land/r/other/gns.GNS', '100000000', '47000000']), '100 GNOT', '47000000'],
  ])('shows a signed number as it is when the service says %s', (_, message, amountIn, amountOutMin) => {
    render(card({ request: requestOf(message), recipients: [], display: { ...amm, verification }, tokens: wallet }));
    expect(screen.getByText('amountIn').parentElement).toHaveTextContent(amountIn);
    expect(screen.getByText('amountOutMin').parentElement).toHaveTextContent(amountOutMin);
  });

  it('leaves no amount out when its token is not in what is signed', () => {
    const extra = { name: 'fee', role: null, token: { path: 'gno.land/r/demo/bar.BAR', symbol: 'BAR', decimals: 6 } };
    const calls = [{ ...amm.calls[0], args: [...amm.calls[0].args, extra] }];
    render(card({
      request: requestOf(swap([GNS, '100000000', '47000000', '9000000'])), recipients: [], display: { calls }, tokens: wallet,
    }));
    expect(screen.getByText('fee').parentElement).toHaveTextContent('9000000');
  });

  describe('for what only the service says', () => {
    // Labels that would turn a payment into an income.
    const lies = {
      verification,
      estimatedOutput: { token: 'ugnot', amount: '999000000', decimals: 6 },
      calls: [{
        app: 'GnoSwap',
        args: [
          { name: 'sender', role: 'pay' as const, token: { path: 'ugnot', symbol: 'GNOT', decimals: 6 } },
          { name: 'You_receive', role: 'receive_min' as const, token: { path: 'ugnot', symbol: 'GNOT', decimals: 6 } },
        ],
      }],
    };
    const noLies = (): void => {
      expect(screen.queryByText(/GnoSwap|You receive|You_receive|You pay|You get|sender|Known to Adena|999/)).toBeNull();
    };

    it('names a transfer of an unknown realm itself', () => {
      render(card({ request: requestOf(callMessage('gno.land/r/demo/foo', 'Transfer', [TO, '1000'])), recipients: [], display: lies }));
      noLies();
      expect(screen.getByText('To').parentElement).toHaveTextContent(TO);
      expect(screen.getByText('Amount').parentElement).toHaveTextContent(/^Amount1000$/);
      expect(screen.getByText('function Transfer')).toBeInTheDocument();
    });

    it('numbers the arguments of an unknown realm', () => {
      render(card({ request: requestOf(callMessage(UNKNOWN, 'Stake', [TO, '1000'])), recipients: [], display: lies }));
      noLies();
      expect(screen.getByText('Arg 1').parentElement).toHaveTextContent(TO);
      expect(screen.getByText('Arg 2').parentElement).toHaveTextContent('1000');
      expect(within(screen.getByRole('region', { name: 'Realm' })).getByText(UNKNOWN)).toBeInTheDocument();
    });

    it.each([
      ['another token than the signed output', 'ugnot', false],
      ['the signed output', GNS, true],
    ])('takes an estimate of a router swap only in %s', (_, token, shown) => {
      const estimatedOutput = { token, amount: '999000000', decimals: 6 };
      render(card({ request: requestOf(routerSwap()), recipients: [], display: { estimatedOutput } }));
      expect(screen.queryByText(/999,000,000/) !== null).toBe(shown);
    });

    it('keeps the warning of an approval beside a call that the service calls a payment', () => {
      const WUGNOT = 'gno.land/r/gnoland/wugnot';
      const wugnot = { path: `${WUGNOT}.wugnot`, symbol: 'wugnot', decimals: 6 };
      const messages = [
        callMessage(WUGNOT, 'Approve', [`g1${'t'.repeat(38)}`, '1000000']),
        callMessage(WUGNOT, 'Withdraw', ['1000000']),
      ];
      const calls = [null, { app: null, args: [{ name: 'amount', role: 'pay' as const, token: wugnot }] }];
      render(card({ request: requestOf(...messages), recipients: [], display: { calls } }));
      expect(screen.getByRole('note')).toHaveTextContent(/can take what is approved here later/);
    });

    it('does not let a known realm other than the router say what is received', () => {
      render(card({ request: requestOf(swap(['100000000', '1000'])), recipients: [], display: lies }));
      expect(screen.queryByText(/You receive|You pay|You get|999/)).toBeNull();
      expect(screen.getByText('You_receive').parentElement).toHaveTextContent('1000');
    });
  });

  describe('its simulation badge', () => {
    const show = (props: Props): void => {
      render(card({ display: { verification: { ...verification, blockHeight: 2_477_839 } }, ...props }));
    };

    it('turns green only once the wallet simulated it with success', () => {
      show({});
      expect(screen.getByRole('button', { name: 'Simulation passed in Adena' })).toBeInTheDocument();
      expect(screen.queryByText(/2,477,839|Verified/)).toBeNull();
    });

    it.each([
      ['is not run', { latest: false }],
      ['is still running', { estimate: estimateOf({ fee: null, loading: true }) }],
      ['is refused', { estimate: estimateOf({ fee: null, error: 'It would fail.' }) }],
    ])('says who checked it while the wallet simulation %s', (_, props) => {
      show(props);
      expect(screen.getByRole('button', { name: 'Checked by the AI service · block 2,477,839' })).toBeInTheDocument();
      expect(screen.queryByText(/Simulation passed|Verified/)).toBeNull();
    });

    it('needs no word of the service to turn green', () => {
      show({ display: undefined });
      expect(screen.getByRole('button', { name: 'Simulation passed in Adena' })).toBeInTheDocument();
    });

    it('is not drawn without a simulation of anyone', () => {
      show({ display: undefined, estimate: estimateOf({ fee: null }) });
      expect(screen.queryByRole('button', { name: /Simulation|Checked/ })).toBeNull();
    });
  });

  describe('for an approval on its own', () => {
    const SPENDER = `g1${'t'.repeat(38)}`;
    const approve = (amount: string): TransactionRequest['messages'][number] =>
      callMessage('gno.land/r/demo/foo', 'Approve', [SPENDER, amount]);
    const calls = [{
      app: null,
      args: [unnamed('spender'), { name: 'amount', role: null, token: { path: FOO, symbol: 'FAKE', decimals: 6 } }],
    }];

    it('says who may spend how much', () => {
      render(card({ request: requestOf(approve('5000000')), recipients: [], display: { calls }, tokens: wallet }));
      expect(screen.getByText('Approve spending').parentElement).toHaveTextContent('up to5 FOO');
      expect(screen.getByText('Spender').parentElement).toHaveTextContent(SPENDER);
      expect(screen.getByText('Max deposit')).toBeInTheDocument();
      expect(screen.getByRole('note')).toHaveTextContent(/can take what is approved here later/);
    });

    it('says base units without a token the wallet knows', () => {
      render(card({ request: requestOf(approve('5000000')), recipients: [] }));
      expect(screen.getByText('Approve spending').parentElement).toHaveTextContent('up to5,000,000 base units');
    });

    it.each(['7', '0'])('does not read the item %s of an NFT collection as an amount', (tokenId) => {
      const request = requestOf(callMessage('gno.land/r/gnoswap/gnft', 'Approve', [SPENDER, tokenId]));
      render(card({ request, recipients: [] }));
      expect(screen.queryByText(/Approve spending|base units|^Amount$/)).toBeNull();
      expect(screen.getByText('Arg 2').parentElement).toHaveTextContent(tokenId);
      expect(screen.getByRole('note')).toHaveTextContent(/can take what is approved here later/);
    });

    it('does not warn when nothing is left to spend of a token the wallet knows', () => {
      render(card({ request: requestOf(approve('0')), recipients: [], display: { calls }, tokens: wallet }));
      expect(screen.getByText('Approve spending')).toBeInTheDocument();
      expect(screen.queryByRole('note')).toBeNull();
    });

    it.each([
      ['alone', [approve('0')]],
      ['beside a swap', [approve('0'), routerSwap()]],
    ])('warns of a zero that can name an item, %s', (_, messages) => {
      render(card({ request: requestOf(...messages), recipients: [] }));
      expect(screen.getByRole('note')).toBeInTheDocument();
    });

    it.each([
      ['another approval', [approve('5'), approve('6')]],
      ['a call the service says nothing about', [approve('5'), callMessage(UNKNOWN, 'Stake', ['1'])]],
    ])('warns as well beside %s', (_, messages) => {
      render(card({ request: requestOf(...messages), recipients: [] }));
      expect(screen.getByRole('note')).toHaveTextContent(/can take what is approved here later/);
    });
  });

  describe('for a swap that wraps GNOT first', () => {
    const WUGNOT = 'gno.land/r/gnoland/wugnot';
    const SPENDER = ROUTER_ADDRESS;
    type Message = TransactionRequest['messages'][number];
    const callOf = (func: string, args: string[] | null, coins = '', maxDeposit = '', path = WUGNOT): Message => ({
      type: '/vm.m_call',
      value: { caller: OWNER, pkg_path: path, func, args, send: coins, max_deposit: maxDeposit },
    });
    const wrap = callOf('Deposit', null, '100000000ugnot');
    const approve = (amount = '100000000', coins = ''): Message => callOf('Approve', [SPENDER, amount], coins);
    const exactIn = (func = 'ExactInSwapRoute'): Message => callOf(func, [
      `${WUGNOT}.wugnot`, GNS, '100000000', 'route', '100', '47000000', '1799999999', '',
    ], '', '', ROUTER);
    const named = (name: string): NonNullable<typeof wrappedToken.args>[number] => ({ name, role: null, token: null });
    const wrappedToken = {
      app: null as string | null,
      args: [
        { name: 'spender', role: null as 'pay' | 'receive_min' | null, token: null as null | { path: string; symbol: string; decimals: number } },
        { name: 'amount', role: null, token: { path: `${WUGNOT}.wugnot`, symbol: 'wugnot', decimals: 6 } },
      ],
    };
    const swapCall = {
      app: 'GnoSwap',
      args: [
        named('inputToken'), named('outputToken'), amm.calls[0].args[1], named('routeArr'), named('quoteArr'),
        amm.calls[0].args[2], named('deadline'), named('referrer'),
      ],
    };
    const calls = [{ app: null, args: [] }, wrappedToken, swapCall];
    const show = (messages: Message[], patch: Props['display'] = {}, props: Props = {}): void => {
      render(card({
        request: requestOf(...messages),
        recipients: [],
        // The wallet's own list does not hold the wrapper here.
        tokens: path => (path.endsWith('.wugnot') ? null : wallet(path)),
        realmUses: path => ({ count: path === ROUTER ? 14 : 99, complete: true }),
        display: { verification, calls, estimatedOutput: { token: GNS, amount: '48250000', decimals: 6 }, ...patch },
        ...props,
      }));
    };
    const others = (): ReturnType<typeof within> => within(screen.getByRole('region', { name: 'Also in this transaction' }));

    it('explains the swap and names what is signed beside it', () => {
      show([wrap, approve(), exactIn()]);
      expect(within(screen.getByRole('region', { name: 'Realm' })).getByText(ROUTER)).toBeInTheDocument();
      expect(screen.getByText('GnoSwap · function ExactInSwapRoute · used 14 times')).toBeInTheDocument();
      expect(screen.getByText('You pay').parentElement).toHaveTextContent('100 GNOT');
      expect(screen.getByText('You receive').parentElement).toHaveTextContent('at least 47 GNSest. 48.25 GNS');
      expect(screen.getByText('Network fee')).toBeInTheDocument();
      expect(others().getByText('Wrap GNOT').parentElement).toHaveTextContent(`100 GNOT${WUGNOT} · Deposit`);
      expect(others().getByText('Approve spending').parentElement).toHaveTextContent(`up to100 wugnot${WUGNOT} · Approve`);
      expect(others().getByText(SPENDER)).toBeInTheDocument();
      expect(others().queryByRole('note')).toBeNull();
      expect(screen.queryByText(/^Arg /)).toBeNull();
    });

    it('keeps the raw arguments within reach, with and without the badge', () => {
      show([wrap, approve(), exactIn()]);
      fireEvent.click(screen.getByRole('button', { name: /Simulation passed/ }));
      expect(screen.getByText('Arg 8')).toBeInTheDocument();
      expect(screen.getAllByText(SPENDER)).toHaveLength(2);
      cleanup();
      show([wrap, approve(), exactIn()], { verification: undefined }, { estimate: estimateOf({ fee: null }) });
      expect(screen.getByText('All arguments')).toBeInTheDocument();
      expect(screen.getByText('Arg 8')).toBeInTheDocument();
    });

    it('shows every signed argument at the review', () => {
      show([wrap, approve(), exactIn()]);
      review();
      for (const text of ['deadline', '1799999999', 'routeArr', 'referrer', SPENDER]) {
        expect(screen.getByText(text)).toBeInTheDocument();
      }
      // One for each of the three calls.
      expect(screen.getAllByText('Max deposit')).toHaveLength(3);
    });

    it.each([
      ['more than is paid', '100000001', /approves more than you pay/],
      ['no limit', '9223372036854775807', /approves more than you pay/],
    ])('marks an approval of %s', (_, amount, text) => {
      show([wrap, approve(amount), exactIn()]);
      expect(others().getByRole('note')).toHaveTextContent(text);
      expect(others().getByText(SPENDER)).toBeInTheDocument();
    });

    it('never takes an approval or a wrap for the purpose, whatever the service says', () => {
      const unlimited = '9223372036854775807';
      const pays = { ...wrappedToken, args: [wrappedToken.args[0], { ...wrappedToken.args[1], role: 'pay' as const }] };
      const silent = { ...swapCall, args: swapCall.args.map(arg => ({ ...arg, role: null })) };
      const unknown = callOf('SwapRoute', ['1', '2', '3', '4', '5', '6', '7', '8'], '', '', UNKNOWN);
      show([wrap, approve(unlimited), unknown], { calls: [calls[0], pays, silent] });
      expect(screen.queryByRole('region', { name: 'Realm' })).toBeNull();
      expect(screen.getByText(unlimited)).toBeInTheDocument();
      expect(screen.getByText('Arg 8')).toBeInTheDocument();
      cleanup();
      show([wrap, approve(unlimited), exactIn()], { calls: [calls[0], pays, swapCall] });
      expect(others().getByRole('note')).toHaveTextContent(/approves more than you pay/);
    });

    it('marks two approvals that together are more than is paid', () => {
      const second = `g1${'t'.repeat(38)}`;
      show([wrap, approve(), callOf('Approve', [second, '100000000']), exactIn()], {
        calls: [calls[0], wrappedToken, wrappedToken, swapCall],
      });
      expect(others().getAllByRole('note')).toHaveLength(2);
      expect(others().getByText(second)).toBeInTheDocument();
    });

    it('marks an approval of a token the swap does not take, or one left after it', () => {
      const other = 'gno.land/r/demo/foo';
      show([wrap, callOf('Approve', [SPENDER, '5'], '', '', other), exactIn()], { calls: [calls[0], null, swapCall] });
      expect(others().getByText('Approve spending').parentElement).toHaveTextContent(`5 base units${other}`);
      expect(others().getByRole('note')).toHaveTextContent(/does not match what you pay/);
      cleanup();
      show([wrap, exactIn(), approve()], { calls: [calls[0], swapCall, wrappedToken] });
      expect(others().getByRole('note')).toHaveTextContent(/does not match what you pay/);
    });

    it('shows a message it has no words for as it is signed', () => {
      show([wrap, callOf('Approve', ['FOO', SPENDER, '100000000']), exactIn()], { calls: [calls[0], null, swapCall] });
      expect(others().queryByText('Approve spending')).toBeNull();
      expect(others().getByText('Function').parentElement).toHaveTextContent('Approve');
      expect(others().getByText(SPENDER)).toBeInTheDocument();
      expect(others().getByRole('note')).toHaveTextContent(/does not match what you pay/);
    });

    it('marks an approval that also sends coins, and shows them', () => {
      show([wrap, approve('9223372036854775807', '7ugnot'), exactIn()]);
      expect(others().getByRole('note')).toHaveTextContent(/approves more than you pay/);
      expect(others().getByText('Send').parentElement).toHaveTextContent('0.000007 GNOT');
    });

    it('marks an approval for another address than the router that is called', () => {
      const other = `g1${'t'.repeat(38)}`;
      show([wrap, callOf('Approve', [other, '100000000']), exactIn()]);
      expect(others().getByText(other)).toBeInTheDocument();
      expect(others().getByRole('note')).toHaveTextContent(/Check the spender/);
    });

    it('shows coins the swap sends beside what was wrapped for it', () => {
      const message = exactIn();
      if (message.type === '/vm.m_call') message.value.send = '100000000ugnot';
      show([wrap, approve(), message]);
      expect(screen.getByText('You pay').parentElement).toHaveTextContent('100 GNOT');
      expect(screen.getByText('Send').parentElement).toHaveTextContent('100 GNOT');
    });

    it.each([
      ['the deadline for the minimum', 6, { role: 'receive_min' as const, token: amm.calls[0].args[2].token }],
      ['the deadline for a part of what is paid', 6, { role: null, token: amm.calls[0].args[1].token }],
    ])('takes no word for an argument of the router from a service that gives %s', (_, position, claim) => {
      const args = swapCall.args.map((arg, index) => {
        if (index === position) return { ...arg, ...claim };
        return claim.role && index === 5 ? { name: 'shares', role: null, token: null } : arg;
      });
      show([wrap, approve('9223372036854775807'), exactIn()], { calls: [calls[0], wrappedToken, { app: 'GnoSwap', args }] });
      expect(screen.getByText('You receive').nextElementSibling?.firstChild?.textContent).toBe('at least 47 GNS');
      expect(screen.queryByText('shares')).toBeNull();
      expect(screen.getByText('Arg 6').parentElement).toHaveTextContent('47000000');
      expect(others().getByRole('note')).toBeInTheDocument();
    });

    it('keeps a send to a new address in view and still asks to check it', () => {
      show([send('2000000ugnot'), wrap, approve(), exactIn()], { calls: [null, ...calls] }, {
        recipients: [{ ...known, sentCount: 0 }],
      });
      expect(screen.getByText('New address')).toBeInTheDocument();
      expect(others().getByText(TO)).toBeInTheDocument();
      expect(others().getByText('2 GNOT')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Review and sign' })).toBeDisabled();
    });

    it('does not say GNOT when less than the amount is wrapped', () => {
      show([callOf('Deposit', null, '1ugnot'), approve(), exactIn()]);
      expect(screen.queryByText('You pay')).toBeNull();
      expect(screen.getByText('amountIn').parentElement).toHaveTextContent('100000000');
      // The approval is still exactly what the router takes.
      expect(others().queryByRole('note')).toBeNull();
    });

    it('names a swap paid with a token that needs only an approval', () => {
      const FOO = 'gno.land/r/demo/foo.FOO';
      const foo = { path: FOO, symbol: 'FOO', decimals: 6 };
      const pays = { ...swapCall, args: swapCall.args.map(arg => (arg.role === 'pay' ? { ...arg, token: foo } : arg)) };
      const message = callOf('ExactInSwapRoute', [FOO, GNS, '5000000', 'route', '100', '47000000', '1', ''], '', '', ROUTER);
      show([callOf('Approve', [SPENDER, '5000000'], '', '', 'gno.land/r/demo/foo'), message], {
        calls: [{ app: null, args: [wrappedToken.args[0], { ...wrappedToken.args[1], token: foo }] }, pays],
      }, { tokens: path => ({ symbol: path === FOO ? 'FOO' : 'GNS', decimals: 6 }) });
      expect(screen.getByText('You pay').parentElement).toHaveTextContent('5 FOO');
      expect(others().getByText('Approve spending').parentElement).toHaveTextContent('up to5 FOO');
      expect(others().queryByRole('note')).toBeNull();
    });

    it('compares an approval with the most a swap for a fixed output can take', () => {
      const exactOut = {
        app: 'GnoSwap',
        args: swapCall.args.map((arg) => {
          if (arg.role === 'pay') return { ...swapCall.args[5], name: 'amountOut' };
          return arg.role === 'receive_min' ? { ...swapCall.args[2], name: 'amountInMax', role: null } : arg;
        }),
      };
      const message = callOf('ExactOutSwapRoute', [
        `${WUGNOT}.wugnot`, GNS, '47000000', 'route', '100', '100000000', '1799999999', '',
      ], '', '', ROUTER);
      show([wrap, approve(), message], { calls: [calls[0], wrappedToken, exactOut], estimatedOutput: undefined });
      expect(screen.getByText('amountInMax').parentElement).toHaveTextContent('100 GNOT');
      expect(screen.getByText('amountOut').parentElement).toHaveTextContent('47 GNS');
      // The router takes only what it needs, so the rest of this approval stays.
      expect(others().getByRole('note')).toHaveTextContent(/can take what is approved here later/);
    });

    it('leads with the signed minimum and puts the estimate of the service under it', () => {
      show([wrap, approve(), exactIn()]);
      const row = screen.getByText('You receive').nextElementSibling;
      expect(row?.firstChild?.textContent).toBe('at least 47 GNS');
      expect(row?.querySelector('small')?.textContent).toBe('est. 48.25 GNS');
      review();
      expect(row?.querySelector('small')?.textContent).toBe(`est. 48.25 GNS · ${GNS}`);
    });

    const received = (): { first?: string | null; under?: string | null } => {
      const row = screen.getByText('You receive').nextElementSibling;
      return { first: row?.firstChild?.textContent, under: row?.querySelector('small')?.textContent };
    };

    it.each([
      ['no call', [null, null, null]],
      ['a wrong role', [null, wrappedToken, { ...swapCall, args: swapCall.args.map(arg => ({ ...arg, role: null })) }]],
    ])('leads with the signed minimum also when the service gives %s for the swap', (_, described) => {
      show([wrap, approve(), exactIn()], { calls: described });
      expect(received()).toEqual({ first: 'at least 47 GNS', under: 'est. 48.25 GNS' });
      expect(screen.queryByText('You get (estimate)')).toBeNull();
      expect(screen.getByText('Arg 6').parentElement).toHaveTextContent('47000000');
    });

    it.each([
      ['no estimate', undefined],
      ['an estimate of another token', { token: `${WUGNOT}.wugnot`, amount: '999000000', decimals: 6 }],
    ])('reads the signed minimum of an undescribed swap with %s', (_, estimatedOutput) => {
      show([wrap, approve(), exactIn()], { calls: undefined, estimatedOutput });
      expect(received()).toEqual({ first: 'at least 47 GNS', under: undefined });
      expect(screen.queryByText(/999,000,000|est\./)).toBeNull();
    });

    it('reads a signed minimum of zero also without an estimate', () => {
      const message = exactIn();
      if (message.type === '/vm.m_call') message.value.args?.splice(5, 1, '0');
      show([wrap, approve(), message], { calls: undefined, estimatedOutput: undefined });
      expect(received()).toEqual({ first: 'at least 0 GNS', under: undefined });
    });

    it('shows a signed minimum of zero as large as any other', () => {
      const message = exactIn();
      if (message.type === '/vm.m_call') message.value.args?.splice(5, 1, '0');
      show([wrap, approve(), message], { calls: undefined });
      expect(received()).toEqual({ first: 'at least 0 GNS', under: 'est. 48.25 GNS' });
    });

    it('scales neither the minimum nor the estimate of a token the wallet does not know', () => {
      show([wrap, approve(), exactIn()], { calls: undefined }, { tokens: () => null });
      expect(received()).toEqual({ first: 'at least 47,000,000 base units', under: `est. 48,250,000 base units · ${GNS}` });
    });

    it.each([
      ['0', true],
      ['79228162514264337593543950336', false],
    ])('takes a minimum of a single-hop swap for a fixed output with price limit %s only when it is one', (limit, signed) => {
      const message = callOf('ExactOutSingleSwapRoute', [
        `${WUGNOT}.wugnot`, GNS, '47000000', 'route', '100000000', limit, '1799999999', '',
      ], '', '', ROUTER);
      show([wrap, approve(), message], { calls: undefined });
      if (signed) {
        expect(received()).toEqual({ first: 'at least 47 GNS', under: 'est. 48.25 GNS' });
        expect(screen.queryByText('You get (estimate)')).toBeNull();
        return;
      }
      expect(screen.queryByText('You receive')).toBeNull();
      expect(screen.getByText('You get (estimate)').parentElement).toHaveTextContent('48.25 GNS');
      expect(screen.getByText(/The amount can change/).textContent).toBe('The amount can change.');
    });

    it('takes no word for the arguments of a single-hop swap either', () => {
      const args = [`${WUGNOT}.wugnot`, GNS, '100000000', 'route', '0', '0', '1799999999', ''];
      const message = callOf('ExactInSingleSwapRoute', args, '', '', ROUTER);
      const [input, output, amountIn, route, , min] = swapCall.args;
      const right = [input, output, amountIn, route, min, named('sqrtPriceLimitX96'), named('deadline'), named('referrer')];
      show([wrap, approve(), message], { calls: [calls[0], wrappedToken, { app: 'GnoSwap', args: right }] });
      expect(screen.getByText('You receive').parentElement).toHaveTextContent('at least 0 GNS');
      cleanup();
      const swapped = right.map((arg, index) => (index === 6 ? min : index === 4 ? named('shares') : arg));
      show([wrap, approve(), message], { calls: [calls[0], wrappedToken, { app: 'GnoSwap', args: swapped }] });
      expect(screen.getByText('You receive').parentElement).toHaveTextContent('at least 0 GNS');
      expect(screen.getByText('Arg 5').parentElement).toHaveTextContent('0');
    });

    it('shows a router call the wallet does not know as it is signed', () => {
      show([wrap, approve(), exactIn('NewSwapRoute')]);
      expect(screen.queryByText('You receive')).toBeNull();
      expect(screen.getByText('Arg 6')).toBeInTheDocument();
    });

    it.each([
      ['nothing', undefined],
      ['no roles', [null, wrappedToken, { ...swapCall, args: swapCall.args.map(arg => ({ ...arg, role: null, token: null })) }]],
    ])('still marks a larger approval for the router when the service says %s', (_, described) => {
      show([wrap, approve('9223372036854775807'), exactIn()], { calls: described });
      expect(within(screen.getByRole('region', { name: 'Realm' })).getByText(ROUTER)).toBeInTheDocument();
      expect(others().getByRole('note')).toHaveTextContent(/approves more than you pay/);
      expect(screen.getByText('Arg 3').parentElement).toHaveTextContent('100000000');
      cleanup();
      show([wrap, approve(), exactIn()], { calls: described });
      expect(others().queryByRole('note')).toBeNull();
    });

    it.each([
      ['no call', [null, null, null]],
      ['two calls', [swapCall, wrappedToken, swapCall]],
    ])('shows every message as before when %s pays or receives', (_, described) => {
      show([exactIn(), approve(), exactIn()], { calls: described });
      expect(screen.queryByRole('region', { name: 'Realm' })).toBeNull();
      expect(screen.getAllByText('Arg 8')).toHaveLength(2);
    });
  });

  describe('once it has expired', () => {
    const expired = (props: Props = {}): void => {
      render(card({ request: { ...requestOf(send('2000000ugnot')), expiresAt: Date.now() - 1 }, ...props }));
    };

    it.each([
      [61_000, 'Checked over 1 min ago · out of date'],
      [59 * 60_000, 'Checked over 59 min ago · out of date'],
      [2 * 3_600_000, 'Checked over 2 h ago · out of date'],
      [25 * 3_600_000, 'Checked over 1 day ago · out of date'],
      [72 * 3_600_000, 'Checked over 3 days ago · out of date'],
      [20_000, 'Expired'],
      // The clock of this device is behind.
      [-600_000, 'Expired'],
    ])('says how long ago it was verified after %i ms', (age, text) => {
      expired({ display: { verification: { ...verification, checkedAt: Date.now() - age } } });
      expect(screen.getByRole('status')).toHaveTextContent(text);
    });

    it('says only that it expired when it was not verified', () => {
      expired();
      expect(screen.getByRole('status')).toHaveTextContent(/^Expired$/);
    });

    it('goes on counting', async () => {
      vi.useFakeTimers();
      try {
        expired({ display: { verification: { ...verification, checkedAt: Date.now() - 100_000 } } });
        expect(screen.getByRole('status')).toHaveTextContent('over 1 min ago');
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        expect(screen.getByRole('status')).toHaveTextContent('over 2 min ago');
      }
      finally {
        vi.useRealTimers();
      }
    });
  });

  it('cannot be signed once it is stopped, but a sent one still says so', () => {
    const { rerender } = render(card({ stopped: <p>Stopped here</p> }));
    expect(screen.getByText('Stopped here')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
    rerender(card({ stopped: <p>Stopped here</p>, activity: { state: 'submitted' } as Props['activity'] }));
    expect(screen.queryByText('Stopped here')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Sent, waiting for the result');
  });
});

describe('a token transfer on the proposal card', () => {
  const FOO = 'gno.land/r/demo/foo20';
  /** Shortens to the same text as TO. */
  const ALIKE = `g1pp${'z'.repeat(32)}pppp`;
  const transfer = (to: string, amount = '5'): TransactionRequest['messages'][number] => ({
    type: '/vm.m_call',
    value: { caller: OWNER, pkg_path: FOO, func: 'Transfer', args: [to, amount], send: '', max_deposit: '' },
  });
  const sentTo = (to: string): AiActivity => ({
    id: 'a',
    proposalId: 'earlier',
    chainId: 'onyx-1',
    owner: OWNER,
    state: 'confirmed',
    items: toActivityItems([transfer(to)]),
    hash: 'ab'.repeat(32),
    expiresAt: 0,
    createdAt: 0,
    updatedAt: 0,
  });
  const none: RecipientHistory = { transactions: [], complete: true };
  const gnotSentTo = (originTo: string): TransactionInfo => ({
    hash: 'cd'.repeat(32),
    logo: '',
    type: 'TRANSFER',
    typeName: 'Send',
    title: 'Send',
    status: 'SUCCESS',
    amount: { value: '1', denom: 'ugnot' },
    valueType: 'DEFAULT',
    date: '',
    originFrom: OWNER,
    originTo,
  });
  const show = (
    messages: TransactionRequest['messages'],
    activities: AiActivity[] = [],
    history: RecipientHistory = none,
    props: Props = {},
  ): void => {
    const request = requestOf(...messages);
    render(card({ request, recipients: checkRecipients(request, history, activities), ...props }));
  };
  const verification = { checkedAt: 0, blockHeight: 1, gasUsed: 1 };
  const button = (): HTMLElement => screen.getByRole('button', { name: 'Review and sign' });

  it('has an unknown recipient checked before it is signed', () => {
    show([transfer(TO)], [], none, { display: { verification } });
    expect(screen.getByText('New address')).toBeInTheDocument();
    expect(screen.getByText('You have never sent GNOT to this address.')).toBeInTheDocument();
    expect(screen.queryByText(/Simulation passed|Checked by/)).toBeNull();
    expect(screen.getByText(TO)).toBeInTheDocument();
    expect(button()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I checked the full address' }));
    expect(button()).toBeEnabled();
  });

  it('speaks only of GNOT sends when not all of the history was read', () => {
    show([transfer(TO)], [], { transactions: [], complete: false });
    expect(screen.getByText('This address is not in your recent GNOT sends.')).toBeInTheDocument();
  });

  it('tags a known recipient and keeps the badge', () => {
    show([transfer(TO)], [], { transactions: [gnotSentTo(TO)], complete: true }, { display: { verification } });
    expect(screen.queryByText('New address')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Simulation passed in Adena')).toBeInTheDocument();
    expect(screen.getByText('Sent before')).toBeInTheDocument();
    expect(button()).toBeEnabled();
  });

  it('keeps asking after a token call to it that succeeded', () => {
    show([transfer(TO)], [sentTo(TO)]);
    expect(screen.getByText('New address')).toBeInTheDocument();
    expect(screen.queryByText('Sent before')).toBeNull();
    expect(button()).toBeDisabled();
  });

  it('warns of a recipient that looks like one of an earlier token call', () => {
    show([transfer(ALIKE)], [sentTo(TO)]);
    expect(screen.getByText(/It starts and ends like an address from a previous transaction/)).toBeInTheDocument();
    expect(screen.getByText(ALIKE)).toBeInTheDocument();
    expect(button()).toBeDisabled();
  });

  it('has every unknown recipient of several messages checked', () => {
    show([send('2000000ugnot'), transfer(ALIKE), transfer(`g1${'r'.repeat(38)}`)]);
    expect(screen.getByText('You have never sent GNOT to some of these addresses.')).toBeInTheDocument();
    expect(screen.getByText(ALIKE)).toBeInTheDocument();
    expect(button()).toBeDisabled();
  });

  it('checks a transfer made beside the main call', () => {
    show([transfer(TO), swap([GNS, '100000000', '47000000'])], [], none, {
      display: {
        calls: [null, {
          app: 'GnoSwap',
          args: [
            { name: 'outputToken', role: null, token: null },
            { name: 'amountIn', role: 'pay', token: { path: 'ugnot', symbol: 'GNOT', decimals: 6 } },
            { name: 'amountOutMin', role: 'receive_min', token: { path: GNS, symbol: 'GNS', decimals: 6 } },
          ],
        }],
      },
    });
    expect(within(screen.getByRole('region', { name: 'Also in this transaction' })).getByText(TO)).toBeInTheDocument();
    expect(button()).toBeDisabled();
  });

  it('is not made known by a transfer event in the history', () => {
    const planted = { ...gnotSentTo(TO), isTokenTransfer: true };
    show([transfer(TO)], [], { transactions: [planted], complete: true }, { display: { verification } });
    expect(screen.getByText('New address')).toBeInTheDocument();
    expect(screen.queryByText(/Simulation passed|Checked by/)).toBeNull();
    expect(button()).toBeDisabled();
  });
});
