import '@testing-library/jest-dom/vitest';

import type { ExchangesCard, InputRequestCard, RealmsCard } from '@adena-wallet/ai-sdk';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import React, { ReactElement } from 'react';
import { ThemeProvider } from 'styled-components';

import { AiPriceCard, AiPriceCardProps } from '../ai-price-card';
import { AiWalletInputRequestCard } from '../ai-wallet-input-request-card';
import { AiAlternativesCard } from './ai-alternatives-card';
import { AiExchangesCard } from './ai-exchanges-card';
import { AiInputRequestCard } from './ai-input-request-card';
import { AiRealmsCard, realmMessage } from './ai-realms-card';

const mocks = vi.hoisted(() => ({
  fee: { fee: null as unknown, error: null as string | null },
  estimate: vi.fn(),
  initialized: true as boolean | null,
}));
vi.mock('@hooks/ai/use-ai-transaction-fee', () => ({
  useAiTransactionFee: (request: unknown): unknown => {
    mocks.estimate(request);
    return mocks.fee;
  },
}));
vi.mock('@hooks/use-current-account', () => ({ useCurrentAccount: (): unknown => ({ currentAddress: 'g1owner' }) }));
vi.mock('@hooks/wallet/use-get-account-info', () => ({
  useIsInitializedAccount: (): boolean | null => mocks.initialized,
}));
vi.mock('@hooks/use-network', () => ({ useNetwork: (): unknown => ({ currentNetwork: { networkId: 'onyx-1' } }) }));
vi.mock('@hooks/use-context', () => ({ useAdenaContext: (): unknown => ({ transactionHistoryService: {} }) }));
vi.mock('@hooks/ai/use-own-history', () => ({
  useOwnHistory: (): unknown => ({ transactions: [], complete: true }),
}));
vi.mock('@hooks/ai/use-ai-activities', () => ({ useAiActivities: (): unknown => [] }));
vi.mock('@hooks/ai/use-saved-addresses', () => ({ useReadSavedAddresses: (): unknown => [] }));
vi.mock('@tanstack/react-query', () => ({ useQueries: (): unknown[] => [] }));

const cardContext = { chainId: 'onyx-1', latest: true, canAsk: true, onAsk: vi.fn(), onOpenLink: vi.fn() };
const show = (node: ReactElement): ReturnType<typeof render> =>
  render(<ThemeProvider theme={theme}>{node}</ThemeProvider>);

describe('the chips of a price', () => {
  const history = {
    days: 7,
    source: 'GnoSwap',
    points: [{ at: 1, price: '0.1' }, { at: 2, price: '0.2' }],
  };
  const price = (props: Partial<AiPriceCardProps>): ReactElement =>
    <AiPriceCard price='0.14' change24h={null} balance={null} worth={null} {...props} />;

  it('asks where to buy and enlarges the chart without asking', () => {
    const onClickBuy = vi.fn();
    show(price({ history, onClickBuy }));
    const chart = (): HTMLElement => screen.getByRole('img', { name: /last 7 days/ });
    expect(chart()).toHaveAttribute('width', '96');
    fireEvent.click(screen.getByRole('button', { name: '7-day chart' }));
    expect(chart()).toHaveAttribute('width', '100%');
    expect(screen.getByText('7-day price · GnoSwap', { selector: 'span' })).toBeInTheDocument();
    expect(onClickBuy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Where can I buy GNOT?' }));
    expect(onClickBuy).toHaveBeenCalledTimes(1);
  });

  it('turns off the asking chip with the buttons, and has none for a token without history', () => {
    const view = show(price({ history, onClickBuy: vi.fn(), disabled: true }));
    expect(screen.getByRole('button', { name: 'Where can I buy GNOT?' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '7-day chart' })).toBeEnabled();
    view.unmount();
    show(price({}));
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('the pairs of exchanges', () => {
  it('shows the host of every link, after the pair where one is set', () => {
    const card: ExchangesCard = {
      kind: 'exchanges',
      sourceChain: 'onyx-1',
      items: [
        { name: 'KuCoin', url: 'https://www.kucoin.com/trade/GNOT-USDT', pair: 'GNOT / USDT' },
        { name: 'MEXC', url: 'https://www.mexc.com/exchange/GNOT_USDT' },
      ],
    };
    show(<AiExchangesCard {...cardContext} card={card} />);
    expect(screen.getByRole('button', { name: /KuCoin/ })).toHaveTextContent('GNOT / USDT');
    expect(screen.getByRole('button', { name: /KuCoin/ })).toHaveTextContent('www.kucoin.com');
    expect(screen.getByRole('button', { name: /MEXC/ })).toHaveTextContent('www.mexc.com');
  });
});

describe('a chosen recipient', () => {
  it('is sent once for two taps the card hears of too late', () => {
    const onAsk = vi.fn();
    const address = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
    show(
      <AiInputRequestCard
        {...cardContext}
        onAsk={onAsk}
        card={{
          kind: 'input_request',
          question: 'Who to?',
          request: 'Send 1 GNOT',
          fields: [{ type: 'address', label: 'Recipient', unit: null, options: [] }],
        }}
        wallet={{ recent: [{ address, count: 1, lastAt: null, height: null }], complete: true, savedRead: true }}
      />,
    );
    fireEvent.click(screen.getByText(address));
    fireEvent.click(screen.getByText(address));
    expect(onAsk.mock.calls).toEqual([[`Send 1 GNOT\n\nRecipient: ${address}`]]);
  });
});

describe('a reply the chat refused', () => {
  it('can be sent again from the same form', () => {
    const onAsk = vi.fn(() => false);
    show(
      <AiInputRequestCard
        {...cardContext}
        onAsk={onAsk}
        card={{
          kind: 'input_request',
          question: 'How much?',
          request: 'Send GNOT',
          fields: [{ type: 'amount', label: 'Amount', unit: 'GNOT', options: [] }],
        }}
      />,
    );
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onAsk).toHaveBeenCalledTimes(2);
  });
});

describe('recipients that arrive late', () => {
  it('go below the rows already drawn, which stay under the pointer', () => {
    const onAsk = vi.fn();
    const [first, second, third] = [
      'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj',
      'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5',
      'g1ffzxha57dh0qgv9ma5v393ur0zexfvp6lsjpae',
    ];
    const sent = (address: string, count: number): object => ({ address, count, lastAt: null, height: null });
    const card = (...recent: object[]): ReactElement => (
      <ThemeProvider theme={theme}>
        <AiInputRequestCard
          {...cardContext}
          onAsk={onAsk}
          card={{
            kind: 'input_request',
            question: 'Who to?',
            request: null,
            fields: [{ type: 'address', label: 'Recipient', unit: null, options: [] }],
          }}
          wallet={{ recent: recent as never, complete: false, savedRead: true }}
        />
      </ThemeProvider>
    );
    const view = render(card(sent(first, 2), sent(second, 1)));
    view.rerender(card(sent(third, 9), sent(second, 5), sent(first, 2)));
    const rows = screen.getAllByText(/^g1/).map(row => row.textContent);
    expect(rows).toEqual([first, second, third]);
    fireEvent.click(screen.getByText(first));
    expect(onAsk.mock.calls).toEqual([[first]]);
  });
});

describe('the alternatives', () => {
  it('asks nothing while the chat takes no message', () => {
    const onAsk = vi.fn();
    show(
      <AiAlternativesCard
        {...cardContext}
        canAsk={false}
        onAsk={onAsk}
        card={{ kind: 'alternatives', items: ['capabilities'] }}
      />,
    );
    expect(screen.getByRole('button', { name: /What can Adena AI do/ })).toBeDisabled();
  });
});

const GNOSWAP = (name: string): string => `gno.land/r/gnoswap/${name}`;

describe('the use of an app', () => {
  it('counts the realms of the app of the first one, never a look-alike or one without it', () => {
    const usageOf = vi.fn(() => ({ count: 3, complete: true, never: false }));
    const card: RealmsCard = {
      kind: 'realms',
      purpose: 'info',
      items: [
        { path: GNOSWAP('router'), app: 'GnoSwap', status: 'verified' },
        { path: GNOSWAP('pool'), app: 'GnoSwap', status: 'verified' },
        { path: 'gno.land/r/gnoswapp/router', app: 'GnoSwap', status: 'look_alike' },
        { path: 'gno.land/r/demo/foo', app: null, status: null },
      ],
      notFound: [],
    };
    show(<AiRealmsCard {...cardContext} card={card} wallet={{ networkName: 'Onyx', usageOf, onOpenScanner: vi.fn() }} />);
    expect(usageOf).toHaveBeenCalledWith([GNOSWAP('router'), GNOSWAP('pool')]);
    expect(screen.getByText('3 times')).toBeInTheDocument();
  });

  it('counts only itself for a first realm without an app', () => {
    const usageOf = vi.fn(() => undefined);
    const card: RealmsCard = {
      kind: 'realms',
      purpose: 'info',
      items: [{ path: 'gno.land/r/demo/a', app: null }, { path: 'gno.land/r/demo/b', app: null }],
      notFound: [],
    };
    show(<AiRealmsCard {...cardContext} card={card} wallet={{ networkName: 'Onyx', usageOf, onOpenScanner: vi.fn() }} />);
    expect(usageOf).toHaveBeenCalledWith(['gno.land/r/demo/a']);
  });
});

describe('the message of a chosen realm', () => {
  const PICK = GNOSWAP('router');
  const MISSING = 'gno.land/r/demo/foo';
  const card: RealmsCard = { kind: 'realms', items: [], notFound: [MISSING], request: 'Call it' };
  const message = (question?: string, notFound = card.notFound): string =>
    realmMessage({ ...card, notFound }, PICK, question);
  const usual = `Call it\n\nRealm: ${PICK}`;

  it.each([
    [`What is ${MISSING}?`, `What is ${PICK}?`],
    [`Open http://${MISSING}.`, `Open ${PICK}.`],
    [`${MISSING} or ${MISSING}`, `${PICK} or ${PICK}`],
  ])('takes the place of the wrong path in %s', (question, sent) => {
    expect(message(question)).toBe(sent);
  });

  it.each([`What is ${MISSING}bar?`, `What is ${MISSING}/v2?`, `What is ${MISSING}-v2?`, 'What is it?'])(
    'is the usual one for %s',
    question => expect(message(question)).toBe(usual),
  );

  it('is the usual one unless exactly one wrong path stands in the text', () => {
    const other = 'gno.land/r/demo/bar';
    expect(message(`${MISSING} ${other}`, [MISSING, other])).toBe(usual);
    expect(message(`What is ${MISSING}?`, [other, MISSING])).toBe(`What is ${PICK}?`);
    expect(message()).toBe(usual);
  });

  it('does not send again a saved address that was added to the words', () => {
    const address = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
    expect(message(`Call ${MISSING}\n\nRecipient: jin (${address})`)).toBe(usual);
  });

  it('takes only a realm path out of what the user wrote', () => {
    expect(message('Do not send 1 GNOT', ['Do not '])).toBe(usual);
  });
});

describe('a known amount', () => {
  const card: InputRequestCard = {
    kind: 'input_request',
    question: 'Who to?',
    request: 'Send 50 GNOT',
    fields: [{ type: 'address', label: 'Recipient', unit: null, options: [] }],
    knownAmount: { value: '50', unit: 'GNOT' },
  };
  const identity = { chainId: 'onyx-1', owner: 'g1owner', signer: 'g1owner' };
  const account = { identity } as React.ComponentProps<typeof AiWalletInputRequestCard>['account'];
  const form = (patch: Partial<InputRequestCard> = {}): void => {
    show(<AiWalletInputRequestCard {...cardContext} account={account} card={{ ...card, ...patch }} />);
  };

  beforeEach(() => {
    mocks.estimate.mockClear();
    mocks.initialized = true;
    mocks.fee = { fee: { gasFee: 1_000 }, error: null };
  });

  it('is shown with the fee of a send of GNOT', () => {
    form();
    expect(screen.getByText('Amount and fee are ready: 50 GNOT, fee 0.001 GNOT.')).toBeInTheDocument();
    expect(mocks.estimate).toHaveBeenLastCalledWith(expect.objectContaining({
      messages: [{ type: '/bank.MsgSend', value: { from_address: 'g1owner', to_address: 'g1owner', amount: '1ugnot' } }],
    }));
  });

  it.each<[string, () => void, Partial<InputRequestCard>, number]>([
    ['the estimate fails', (): void => {
      mocks.fee = { fee: null, error: 'offline' };
    }, {}, 1],
    ['an estimate would sign', (): void => {
      mocks.initialized = false;
    }, {}, 0],
    ['the amount is of a token', (): void => undefined, { knownAmount: { value: '50', unit: 'GNS' } }, 0],
  ])('is shown without a fee when %s', (_, arrange, patch, estimates) => {
    arrange();
    form(patch);
    expect(screen.getByText(`Amount is ready: 50 ${patch.knownAmount?.unit ?? 'GNOT'}.`)).toBeInTheDocument();
    expect(mocks.estimate).toHaveBeenCalledTimes(estimates);
  });

  it('is not estimated for a form the chat has moved past', () => {
    show(<AiWalletInputRequestCard {...cardContext} latest={false} account={account} card={card} />);
    expect(screen.queryByText(/ready/)).toBeNull();
    expect(mocks.estimate).not.toHaveBeenCalled();
  });
});
