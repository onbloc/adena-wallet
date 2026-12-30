const mocks = vi.hoisted(() => ({
  account: null as unknown,
  chainId: 'onyx-1',
  rpcUrl: 'https://rpc',
  stored: {} as { accountId?: string; rpcUrl?: string },
  sign: vi.fn(),
  signWithLedger: vi.fn(),
  openLedger: vi.fn(),
  portfolio: { gnot: null as string | null, tokenPrices: {} as Record<string, unknown> },
  history: vi.fn(async (): Promise<unknown> => ({ page: { hasNext: false, cursor: null }, transactions: [] })),
  walletHistory: [] as unknown[] | null,
  walletHistoryFailed: false,
  historyApi: true,
  steps: [] as string[],
  balance: 5_000_000,
  networkFee: {} as Record<string, unknown>,
  createDocument: vi.fn(),
  initialized: true,
  createTransaction: vi.fn(),
  createWithLedger: vi.fn(),
  broadcast: vi.fn(),
  addressBook: [] as { name: string; address: string }[],
  addressBookError: null as Error | null,
  addressBookRead: undefined as Promise<void> | undefined,
  otherAccounts: [] as unknown[],
}));

vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => {
    const address = (mocks.account as { address: string }).address;
    return { currentAccount: mocks.account, currentAddress: address, currentFundingAddress: address };
  },
}));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({
    currentNetwork: { chainId: mocks.chainId, rpcUrl: mocks.rpcUrl, networkId: mocks.chainId, networkName: 'Onyx' },
  }),
}));
vi.mock('@hooks/use-context', () => ({
  useWalletContext: (): unknown => ({
    wallet: { accounts: [mocks.account, ...mocks.otherAccounts], clone: (): object => ({}) },
    gnoProvider: { getBalance: async (): Promise<number> => mocks.balance },
  }),
  useAdenaContext: (): unknown => ({
    addressBookService: {
      getAddressBook: async (): Promise<{ name: string; address: string }[]> => {
        await mocks.addressBookRead;
        if (mocks.addressBookError) throw mocks.addressBookError;
        return mocks.addressBook;
      },
    },
    walletService: { reload: (): void => undefined },
    accountService: { getAccountNames: async () => ({}), getCurrentAccountId: async () => mocks.stored.accountId ?? (mocks.account as { id: string }).id },
    chainService: {
      getCurrentNetwork: async () => ({ chainId: mocks.chainId, rpcUrl: mocks.stored.rpcUrl ?? mocks.rpcUrl }),
      getSelection: async () => ({
        accountId: mocks.stored.accountId ?? (mocks.account as { id: string }).id,
        network: { chainId: mocks.chainId, rpcUrl: mocks.stored.rpcUrl ?? mocks.rpcUrl },
      }),
    },
    transactionService: {
      signArbitraryDoc: mocks.sign,
      signArbitraryDocWithLedger: mocks.signWithLedger,
      createDocument: mocks.createDocument,
      createTransaction: mocks.createTransaction,
      createTransactionWithLedger: mocks.createWithLedger,
      createHash: (): string => 'ab'.repeat(32),
      encodeTransaction: (): string => 'tx',
      // Like the real service, each one keeps the node it was made for.
      getGnoProvider: ((rpcUrl: string) => (): object => ({
        sendTransactionCommit: async (tx: string, maySend?: () => Promise<boolean>): Promise<unknown> => {
          if (maySend && !(await maySend())) throw new Error('The transaction may not be sent any more');
          return mocks.broadcast(tx, rpcUrl);
        },
      }))(mocks.rpcUrl),
    },
    transactionHistoryService: { supported: true, supportedApi: mocks.historyApi, fetchAllTransactionHistory: mocks.history },
  }),
}));
vi.mock('@hooks/use-account-chain-addresses', () => ({
  useAccountChainAddresses: (): unknown =>
    [{ chain: { chainGroup: 'gno' }, address: (mocks.account as { address: string }).address }],
}));
vi.mock('@hooks/use-account-name', () => ({ useAccountName: (): unknown => ({ accountNames: {} }) }));
vi.mock('@hooks/ai/use-wallet-history', () => ({
  useWalletHistory: (): unknown => ({
    data: mocks.walletHistory, status: mocks.walletHistory ? 'success' : 'loading', isLoadingError: mocks.walletHistoryFailed, isSupported: true, hasNextPage: false, isFetching: false, fetchNextPage: vi.fn(),
  }),
}));
vi.mock('@hooks/use-token-metainfo', () => ({
  useTokenMetainfo: (): unknown => ({
    resolveTransactionAmount: ({ value, denom }: { value: string; denom: string }) =>
      denom.endsWith('.GNS') ? { value: String(Number(value) / 1e6), denom: 'GNS', resolved: true } : { value, denom, resolved: false },
  }),
}));
vi.mock('@hooks/wallet/use-get-account-info', () => ({
  useIsInitializedAccount: (): boolean => mocks.initialized,
  useGetAccountInfo: (): unknown => ({ isLoading: false }),
}));
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));
vi.mock('@hooks/wallet/use-network-fee', () => ({ useNetworkFee: (): unknown => mocks.networkFee }));
vi.mock('@hooks/wallet/use-home-lifecycle', () => ({ useHomeLifecycle: vi.fn() }));
vi.mock('@hooks/use-token-balance', () => ({
  useTokenBalance: (): unknown => ({
    currentBalances: mocks.portfolio.gnot === null ? [] : [{ networkId: mocks.chainId, tokenId: 'ugnot' }],
  }),
}));
vi.mock('@hooks/wallet/use-main-portfolio', () => ({
  useMainPortfolio: (): unknown => ({
    balance: {
      currentBalances: mocks.portfolio.gnot === null
        ? []
        : [{ main: true, display: true, networkId: mocks.chainId, tokenId: 'ugnot', symbol: 'GNOT', amount: { value: mocks.portfolio.gnot, denom: 'GNOT' } }],
      errorNetworkIds: new Set(),
      loadingTokenKeys: new Set(),
      mainTokenBalance: null,
    },
    tokens: [],
    tokenPrices: mocks.portfolio.tokenPrices,
    portfolioValue: null,
    headline: { mode: 'native', loading: true },
    mainBalanceValue: '',
  }),
}));
vi.mock('@pages/popup/wallet/wallet-main', () => ({
  WalletMain: ({ notice }: { notice?: React.ReactNode }): React.ReactElement => (
    <>
      {notice}
      <p>Wallet home</p>
    </>
  ),
}));
vi.mock('adena-module', async importOriginal => ({
  ...(await importOriginal<object>()),
  AdenaLedgerConnector: { openConnected: mocks.openLedger, fromTransport: (value: unknown): unknown => value },
}));

import { identityKey } from '@adena-wallet/ai-sdk';
import { aiActivityId } from '@common/ai/ai-activity';
import { keepAiConsents, setAiLabsEnabled } from '@common/ai/ai-settings';
import type { AiSendPortMessage, AiTransactionReply } from '@common/ai/ai-transaction-messages';
import { installFakeChrome, removeFakeChrome, TEST_ORIGIN } from '@common/ai/testing/fake-chrome';
import { AiProvider } from '@common/provider/ai/ai-provider';
import { getTokenPriceKeyOf } from '@common/utils/price-utils';
import { AiModeButton } from '@components/pages/ai/ai-mode-button';
import { Labs } from '@pages/popup/certify/labs';
import ToastContainer from '@router/popup/toast-container';
import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoutePath, TokenModel } from '@types';
import { LedgerError } from 'adena-module';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ThemeProvider } from 'styled-components';

import { AiChat } from './chat';
import { AiHistory } from './history';
import { WalletHome } from './wallet-home';

const OWNER = `g1${'q'.repeat(38)}`;
const OTHER = `g1${'p'.repeat(38)}`;
const PROPOSAL_ID = '0123456789abcdef0123456789abcdef';
const accountOf = (type: string, address = OWNER): object =>
  ({ id: `${type}-${address}`, name: 'Account 1', type, address, getAddress: async () => address });

const sse = (event: string, data: unknown, id: number): string =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\nid: run-1_event_${id}\n\n`;
const human = { type: 'human', id: 'h1', content: 'What is Gno?' };
const answer = { type: 'ai', id: 'a1', content: 'A **smart contract** language <img src="https://x.example/a.png">' };
const STARTED = sse('metadata', { run_id: 'run-1', attempt: 1 }, 1);
const FINISHED = [
  sse('values', { messages: [human, answer] }, 2),
  sse('end', { status: 'success' }, 3),
].join('');

type Reply = (init: RequestInit) => Response | Promise<Response>;
const json = (value: unknown, status = 200): Reply => () =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

const stream = (...chunks: (string | Promise<unknown>)[]): Reply => () =>
  new Response(
    new ReadableStream({
      async start(controller): Promise<void> {
        for (const chunk of chunks) {
          if (typeof chunk === 'string') controller.enqueue(new TextEncoder().encode(chunk));
          else await chunk;
        }
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );

describe('AI mode', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let calls: string[];
  let replies: Record<string, Reply>;
  let path = '';

  const count = (route: string): number => calls.filter(call => call === route).length;
  const fetchMock = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const route = `${init.method ?? 'GET'} ${new URL(String(input)).pathname}`;
    calls.push(route);
    return (replies[route] ?? json({}, 404))(init);
  };

  const Location = (): null => {
    path = useLocation().pathname;
    return null;
  };

  const app = (queryClient: QueryClient, serviceUrl: string): React.ReactElement => (
    <JotaiProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[path || RoutePath.Wallet]}>
            <AiProvider serviceUrl={serviceUrl} fetch={fetchMock}>
              <AiModeButton />
              <Location />
              <Routes>
                <Route path={RoutePath.Wallet} element={<WalletHome />} />
                <Route path={RoutePath.AiChat} element={<AiChat />} />
                <Route path={RoutePath.AiHistory} element={<AiHistory />} />
                <Route path={RoutePath.SettingLabs} element={<Labs />} />
                <Route path='*' element={<p>Other screen</p>} />
              </Routes>
              <ToastContainer />
            </AiProvider>
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>
    </JotaiProvider>
  );

  const renderApp = (startPath: string = RoutePath.Wallet, serviceUrl = 'https://ai.example') => {
    path = startPath;
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(app(queryClient, serviceUrl));
    return { ...view, update: () => view.rerender(app(queryClient, serviceUrl)) };
  };

  const enable = (consents = [OWNER, OTHER]): void => {
    areas.local.set('ADENA_LABS_AI_ENABLED', true);
    areas.local.set('ADENA_AI_MODE', true);
    areas.local.set('ADENA_AI_CONSENTS', consents);
  };
  const limitsOf = (remaining: number): Reply =>
    json({
      unlimited: false, period: 'week', limit: 30, used: 30 - remaining, remaining, resets_at: '2027-01-04T00:00:00Z',
    });

  const ask = async (text = 'What is Gno?'): Promise<void> => {
    const input = await screen.findByRole('textbox');
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
  };

  beforeEach(() => {
    areas = installFakeChrome();
    areas.session.set('ENCRYPTED_PASSWORD', 'x');
    calls = [];
    mocks.account = accountOf('HD_WALLET');
    mocks.initialized = true;
    mocks.chainId = 'onyx-1';
    mocks.rpcUrl = 'https://rpc';
    mocks.stored = {};
    mocks.addressBook = [];
    mocks.addressBookError = null;
    mocks.addressBookRead = undefined;
    mocks.otherAccounts = [];
    mocks.portfolio.gnot = null;
    mocks.portfolio.tokenPrices = {};
    mocks.sign.mockReset().mockResolvedValue({ signed: {}, signature: { pubKey: {}, signature: 's' } });
    mocks.signWithLedger.mockReset().mockResolvedValue({ signed: {}, signature: { pubKey: {}, signature: 's' } });
    mocks.openLedger.mockReset().mockResolvedValue({ close: async () => undefined });
    replies = {
      'POST /auth/challenge': (init) => {
        const { signer, chain_id } = JSON.parse(String(init.body)) as { signer: string; chain_id: string };
        return json({
          signer, chain_id, challenge_id: 'c', origin: TEST_ORIGIN, data: 'nonce', purpose: 'auth/SignIn',
        })(init);
      },
      'POST /auth/verify': json({ access_token: 'token', token_type: 'Bearer', expires_in: 3600 }),
      'POST /threads': json({ thread_id: 't1' }),
      'GET /threads/t1': json({ thread_id: 't1' }),
      'POST /threads/t1/runs/stream': stream(STARTED, FINISHED),
      'GET /threads/t1/state': json({ values: { messages: [human, answer] } }),
    };
  });

  afterEach(() => {
    cleanup();
    removeFakeChrome();
  });

  it('shows nothing of the beta in a build without a service', async () => {
    enable();
    renderApp(RoutePath.Wallet, '');
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mode/ })).toBeNull();
  });

  it('can be turned off in Labs and on again', async () => {
    const { container } = renderApp(RoutePath.SettingLabs);
    await screen.findByRole('button', { name: 'Switch to AI mode' });
    const toggle = container.querySelector('.circle')?.parentElement as HTMLElement;
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Switch to AI mode' })).toBeNull());
    expect(areas.local.get('ADENA_LABS_AI_ENABLED')).toBe(false);
    fireEvent.click(toggle);
    expect(await screen.findByRole('button', { name: 'Switch to AI mode' })).toBeInTheDocument();
  });

  it('is on in a new install, asks for consent on the first switch, then stores the choice', async () => {
    mocks.sign.mockClear();
    renderApp();
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to AI mode' }));
    expect(await screen.findByText(/which sends OpenAI what it needs/)).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(mocks.sign).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Not now'));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(areas.local.get('ADENA_AI_MODE')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Switch to AI mode' }));
    const agree = await screen.findByRole('button', { name: 'Turn on AI mode' });
    await waitFor(() => expect(agree).toBeEnabled());
    fireEvent.click(agree);
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(areas.local.get('ADENA_AI_CONSENTS')).toEqual([OWNER]);

    fireEvent.click(screen.getByRole('button', { name: 'Switch to wallet mode' }));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(areas.local.get('ADENA_AI_MODE')).toBe(false);
  });

  it('calls and signs nothing for an account that has not agreed', async () => {
    enable([OWNER]);
    const { update } = renderApp();
    await screen.findByRole('textbox');
    await waitFor(() => expect(count('GET /me/run-limits')).toBe(1));
    calls = [];
    mocks.sign.mockClear();

    mocks.account = accountOf('HD_WALLET', OTHER);
    update();
    expect(await screen.findByText('Turn on AI mode')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(calls).toEqual([]);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('leads an AI screen of an account that has not agreed to the consent', async () => {
    enable([]);
    renderApp(RoutePath.AiHistory);
    expect(await screen.findByText('Turn on AI mode')).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('opens in the stored mode and only reads the requests left', async () => {
    enable();
    replies['GET /me/run-limits'] = limitsOf(4);
    renderApp();
    expect(await screen.findByText('4 of 30')).toBeInTheDocument();
    expect(calls.filter(call => !call.includes('/auth/')).sort())
      .toEqual(['GET /me/prompt-suggestions', 'GET /me/run-limits', 'POST /threads/search']);
  });

  describe('the recent chats on the home', () => {
    const listed = (id: string, status = 'idle'): object => {
      const now = new Date().toISOString();
      return { thread_id: id, created_at: now, updated_at: now, status, metadata: { title: `Chat ${id}` } };
    };
    const suggested = json({ items: [{ kind: 'gnot_price', icon: 'dice', title: 'Price', reason: 'why', prompt: 'Price?' }], ad: null });

    it('are the latest three, between the input and the suggestions, and open', async () => {
      enable();
      replies['GET /me/prompt-suggestions'] = suggested;
      replies['POST /threads/search'] = json([listed('t1'), listed('t2', 'busy'), listed('t3'), listed('t4')]);
      renderApp();
      const first = await screen.findByText('Chat t1');
      expect(screen.getAllByText(/^Chat t/).map(({ textContent }) => textContent)).toEqual(['Chat t1', 'Chat t2', 'Chat t3']);
      expect(screen.getAllByText('Answering...')).toHaveLength(1);
      const isBefore = (a: HTMLElement, b: HTMLElement): boolean =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(isBefore(screen.getByRole('textbox'), first)).toBe(true);
      expect(isBefore(first, await screen.findByText('Price'))).toBe(true);
      fireEvent.click(first);
      expect(await screen.findByText('smart contract')).toBeInTheDocument();
      expect(path).toBe('/ai/chat/t1');
    });

    it.each([['none', json([])], ['a failed read', json({}, 503)]])('leave no gap with %s', async (_, reply) => {
      enable();
      replies['GET /me/prompt-suggestions'] = suggested;
      replies['POST /threads/search'] = reply;
      renderApp();
      expect(await screen.findByText('Price')).toBeInTheDocument();
      expect(screen.queryByText('Recent')).toBeNull();
    });

    it.each([
      ['a chat arrives', json([listed('t1')])],
      ['a failed read recovers', json({}, 503)],
    ])('hold back the suggestions of a second visit too, when %s', async (_, second) => {
      enable();
      replies['GET /me/prompt-suggestions'] = suggested;
      replies['POST /threads/search'] = json([listed('t1')]);
      renderApp();
      const leaveAndReturn = async (): Promise<void> => {
        fireEvent.click(await screen.findByText('Price'));
        await waitFor(() => expect(path).toBe('/ai/chat/t1'));
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        await waitFor(() => expect(path).toBe(RoutePath.Wallet));
      };
      expect(await screen.findByText('Chat t1')).toBeInTheDocument();
      replies['POST /threads/search'] = second;
      await leaveAndReturn();
      expect(await screen.findByText('Price')).toBeInTheDocument();

      let arrive = (): void => undefined;
      const waiting = new Promise<void>(resolve => (arrive = resolve));
      replies['POST /threads/search'] = async init => waiting.then(() => json([listed('t2'), listed('t1')])(init));
      await leaveAndReturn();
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(screen.queryByText('Price')).toBeNull();
      arrive();
      expect(await screen.findByText('Chat t2')).toBeInTheDocument();
      expect(screen.getByText('Price')).toBeInTheDocument();
    });

    it('are hidden when a later read fails', async () => {
      enable();
      replies['GET /me/prompt-suggestions'] = suggested;
      replies['POST /threads/search'] = json([listed('t1')]);
      renderApp();
      fireEvent.click(await screen.findByText('Chat t1'));
      await waitFor(() => expect(path).toBe('/ai/chat/t1'));
      replies['POST /threads/search'] = json({}, 503);
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(await screen.findByText('Price')).toBeInTheDocument();
      expect(screen.queryByText('Chat t1')).toBeNull();
      expect(screen.queryByText('Recent')).toBeNull();
    });

    it('hold back the suggestions, so that none moves under a click', async () => {
      enable();
      replies['GET /me/prompt-suggestions'] = suggested;
      let arrive = (): void => undefined;
      const waiting = new Promise<void>(resolve => (arrive = resolve));
      replies['POST /threads/search'] = async init => waiting.then(() => json([listed('t1')])(init));
      renderApp();
      await waitFor(() => expect(count('POST /threads/search')).toBe(1));
      await waitFor(() => expect(count('GET /me/prompt-suggestions')).toBe(1));
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(screen.queryByText('Price')).toBeNull();
      arrive();
      expect(await screen.findByText('Price')).toBeInTheDocument();
      expect(screen.getByText('Chat t1')).toBeInTheDocument();
    });
  });

  it('offers no input once every request is used', async () => {
    enable();
    replies['GET /me/run-limits'] = limitsOf(0);
    renderApp();
    expect(await screen.findByText('0 of 30 left')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByText('Back to Wallet'));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
  });

  it('answers a deposit without the AI service', async () => {
    enable();
    mocks.portfolio.gnot = '0';
    renderApp();
    fireEvent.click(await screen.findByText('Deposit GNOT to get started'));
    expect(await screen.findByText('I want to deposit GNOT')).toBeInTheDocument();
    expect(screen.getByText(OWNER)).toBeInTheDocument();
    expect(screen.getByText('Send only GNOT on Gno.land Onyx (testnet) to this address.')).toBeInTheDocument();
    expect(calls.some(call => call.includes('/runs') || call === 'POST /threads')).toBe(false);
  });

  const cardOf = (kind: string, prompt: string): object =>
    ({ kind, icon: 'dice', title: `<b>${kind}</b>`, reason: 'why', prompt });

  it('sends the prompt of a service card unchanged', async () => {
    enable();
    const prompt = 'Send GNOT to g1full  address';
    replies['GET /me/prompt-suggestions'] = json({ items: [cardOf('lottery', prompt)], ad: null });
    let body: unknown;
    const run = replies['POST /threads/t1/runs/stream'];
    replies['POST /threads/t1/runs/stream'] = (init) => {
      body = JSON.parse(String(init.body));
      return run(init);
    };
    renderApp();
    fireEvent.click(await screen.findByText('<b>lottery</b>'));
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
    expect(JSON.stringify(body)).toContain(prompt);
    expect(count('POST /threads/t1/runs/stream')).toBe(1);
  });

  it('answers a deposit card of the service itself, also without requests left', async () => {
    enable();
    replies['GET /me/run-limits'] = limitsOf(0);
    replies['GET /me/prompt-suggestions'] = json({
      items: [cardOf('send', 'Send'), cardOf('deposit_fees', 'Deposit')], ad: null,
    });
    renderApp();
    await screen.findByText('0 of 30 left');
    fireEvent.click(await screen.findByText('<b>deposit_fees</b>'));
    expect(await screen.findByText(OWNER)).toBeInTheDocument();
    expect(screen.queryByText('<b>send</b>')).toBeNull();
    expect(calls.some(call => call.includes('/runs') || call === 'POST /threads')).toBe(false);
  });

  it('draws its own address when the service asks for it, and none for another account', async () => {
    enable();
    const addressCard = (id: string, account: string): object => ({
      type: 'tool', status: 'success', id, content: '{}', artifact: { kind: 'deposit_address', chain_id: 'onyx-1', account },
    });
    replies['GET /threads/t1/state'] = json({
      values: { messages: [human, addressCard('c1', OTHER), addressCard('c2', OWNER), answer] },
    });
    renderApp('/ai/chat/t1');
    expect(await screen.findByText(OWNER)).toBeInTheDocument();
    expect(screen.getAllByText('Copy address')).toHaveLength(1);
    expect(screen.queryByText(OTHER)).toBeNull();
  });

  it('shows the prices of the service instead of the one of the wallet', async () => {
    enable();
    mocks.portfolio.gnot = '5';
    const token = { tokenId: 'ugnot', networkId: mocks.chainId, type: 'gno-native' as const, symbol: 'GNOT' };
    mocks.portfolio.tokenPrices = { [getTokenPriceKeyOf(token as TokenModel)]: { usd: 0.5, change24h: null } };
    replies['GET /me/prompt-suggestions'] = json({ items: [cardOf('gnot_price', 'What is the price of GNOT?')], ad: null });
    const quoteOf = (id: string, patch: object): object => ({
      type: 'tool',
      status: 'success',
      id,
      content: '{}',
      artifact: {
        kind: 'token_price',
        chain_id: 'onyx-1',
        asset: 'gno-land',
        symbol: 'GNOT',
        currency: 'USD',
        price: '0.5',
        price_at: null,
        change_24h_percent: null,
        stale: false,
        provider: id,
        source_chain: 'onyx-1',
        ...patch,
      },
    });
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, sse('values', {
      messages: [
        human,
        quoteOf('SameQuote', {}),
        quoteOf('OtherChain', { source_chain: 'gnoland-1' }),
        quoteOf('OtherPrice', { price: '0.7' }),
        answer,
      ],
    }, 2), sse('end', { status: 'success' }, 3));
    renderApp();
    fireEvent.click(await screen.findByText('<b>gnot_price</b>'));
    expect(await screen.findByTitle('Source: OtherChain')).toBeInTheDocument();
    expect(screen.getByTitle('Source: OtherPrice')).toBeInTheDocument();
    expect(screen.getByText('Price on gnoland-1, not on this network')).toBeInTheDocument();
    // One card for each quote of the service, and none of the wallet beside them.
    expect(screen.getAllByRole('region', { name: 'Price' })).toHaveLength(3);
    expect(screen.queryByText('GNOT price · 24h')).toBeNull();
    // The worth is left out when the price is of another chain.
    expect(screen.getAllByText('5 GNOT')).toHaveLength(3);
    expect(screen.getAllByText('$2.50')).toHaveLength(1);
  });

  it('keeps the deposit card of the wallet when the service has no answer', async () => {
    enable();
    mocks.portfolio.gnot = '0';
    replies['GET /me/prompt-suggestions'] = json({}, 503);
    renderApp();
    await waitFor(() => expect(count('GET /me/prompt-suggestions')).toBe(1));
    expect(await screen.findByText('Deposit GNOT to get started')).toBeInTheDocument();
  });

  describe('a saved name', () => {
    // The well-known test1 address of Gno.land.
    const JIN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
    const REQUEST = 'jin 한테 10 GNS 전송해';
    const chat = (): { bodies: string[]; titles: string[] } => {
      const sent = { bodies: [] as string[], titles: [] as string[] };
      enable();
      replies['POST /threads'] = (init) => {
        sent.titles.push((JSON.parse(String(init.body)) as { metadata: { title: string } }).metadata.title);
        return json({ thread_id: 't1' })(init);
      };
      replies['POST /threads/t1/runs/stream'] = (init) => {
        const [{ content }] = (JSON.parse(String(init.body)) as { input: { messages: { content: string }[] } }).input.messages;
        sent.bodies.push(content);
        return stream(STARTED, sse('values', { messages: [{ ...human, content }, answer] }, 2), sse('end', { status: 'success' }, 3))(init);
      };
      renderApp();
      return sent;
    };

    it('goes with its address, which is not offered again', async () => {
      mocks.addressBook = [{ name: 'jin', address: JIN }, { name: 'secret friend', address: OTHER }];
      const sent = chat();
      await ask(REQUEST);
      await waitFor(() => expect(sent.bodies).toEqual([`${REQUEST}\n\nRecipient: jin (${JIN})`]));
      expect(sent.titles).toEqual([REQUEST]);
      expect(await screen.findByRole('heading', { name: REQUEST })).toBeInTheDocument();
      await screen.findByRole('button', { name: 'Send' });
      const input = screen.getByRole('textbox');
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(input).toHaveValue(REQUEST);

      // Changed meanwhile, for example in another window.
      mocks.addressBook = [];
      fireEvent.keyDown(input, { key: 'Enter' });
      await waitFor(() => expect(sent.bodies[1]).toBe(REQUEST));
    });

    it.each([
      ['goes with the address of an own account of that name', false, `${REQUEST}\n\nRecipient: jin (${JIN})`],
      ['goes without an address while the address book cannot be read', true, REQUEST],
    ])('%s', async (_, unreadable, body): Promise<void> => {
      // An own account named like the recipient; the address book may have another one.
      mocks.otherAccounts = [{ id: 'jin', name: 'jin', type: 'HD_WALLET', address: JIN, getAddress: async (): Promise<string> => JIN }];
      if (unreadable) mocks.addressBookError = new Error('The stored address book cannot be read (key)');
      const sent = chat();
      await ask(REQUEST);
      await waitFor(() => expect(sent.bodies).toEqual([body]));
    });

    it('typed with its address is kept as it is, also after a failure', async () => {
      const typed = `Send 10 GNS to jin\n\nRecipient: jin (${OTHER})`;
      mocks.addressBook = [{ name: 'jin', address: JIN }];
      const sent = chat();
      const accept = replies['POST /threads/t1/runs/stream'];
      replies['POST /threads/t1/runs/stream'] = json({}, 422);
      await ask(typed);
      await screen.findByRole('alert');
      expect(screen.getByRole('textbox')).toHaveValue(typed);

      replies['POST /threads/t1/runs/stream'] = accept;
      await ask(typed);
      await waitFor(() => expect(sent.bodies).toEqual([typed]));
      await screen.findByRole('button', { name: 'Send' });
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowUp' });
      expect(screen.getByRole('textbox')).toHaveValue(typed);
    });

    it('changes no earlier request that was typed with the same address', async () => {
      const request = 'Send 10 GNS to jin';
      const typed = `${request}\n\nRecipient: jin (${JIN})`;
      mocks.addressBook = [{ name: 'jin', address: JIN }];
      const sent = chat();
      const sentAs = (...ids: string[]): Reply => (init) => {
        sent.bodies.push(String(init.body));
        const messages = ids.map(id => ({ ...human, id, content: typed }));
        return stream(STARTED, sse('values', { messages: [...messages, answer] }, 2), sse('end', { status: 'success' }, 3))(init);
      };
      const recall = (): HTMLElement => {
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: '' } });
        fireEvent.keyDown(input, { key: 'ArrowUp' });
        return input;
      };
      replies['POST /threads/t1/runs/stream'] = sentAs('h1');
      await ask(typed);
      await waitFor(() => expect(sent.bodies).toHaveLength(1));
      await screen.findByRole('button', { name: 'Send' });

      replies['POST /threads/t1/runs/stream'] = json({}, 422);
      await ask(request);
      await screen.findByRole('alert');
      expect(screen.getByRole('textbox')).toHaveValue(request);
      expect(recall()).toHaveValue(typed);

      // Accepted, it is recalled as it was typed.
      replies['POST /threads/t1/runs/stream'] = sentAs('h1', 'h2');
      await ask(request);
      await waitFor(() => expect(sent.bodies).toHaveLength(2));
      await screen.findByRole('button', { name: 'Send' });
      await waitFor(() => expect(recall()).toHaveValue(request));
    });

    it('that is only similar sends no address', async () => {
      mocks.addressBook = [{ name: 'jim', address: JIN }];
      const sent = chat();
      await ask(REQUEST);
      await waitFor(() => expect(sent.bodies).toEqual([REQUEST]));
    });
  });

  it('stops with Escape and recalls the last request with arrow up', async () => {
    enable();
    let finish = (): void => undefined;
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise<void>(resolve => (finish = resolve)), FINISHED);
    replies['POST /threads/t1/runs/run-1/cancel'] = json({});
    renderApp();
    await ask();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(count('POST /threads/t1/runs/run-1/cancel')).toBe(1));
    await act(async () => finish());
    await screen.findByRole('button', { name: 'Send' });

    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'typed' } });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveValue('typed');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveValue('What is Gno?');
  });

  it('answers a question, once, and keeps HTML and images out', async () => {
    enable();
    const { container } = renderApp();
    await ask();
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
    await waitFor(() => expect(path).toBe('/ai/chat/t1'));
    expect(container.innerHTML).not.toContain('x.example');
    expect(count('POST /threads/t1/runs/stream')).toBe(1);
    expect(mocks.sign).toHaveBeenCalledTimes(1);
    expect(mocks.sign.mock.calls[0][1]).toMatchObject({ purpose: 'auth/SignIn', origin: TEST_ORIGIN, signer: OWNER });
  });

  it('shows the steps of a run until its answer starts', async () => {
    enable();
    let next = (): void => undefined;
    const steps = [
      { id: 'understand', title: 'Understood your request', status: 'done' },
      { id: 'gather', title: 'Looking up data', status: 'active' },
    ];
    let body: unknown;
    replies['POST /threads/t1/runs/stream'] = (init) => {
      body = JSON.parse(String(init.body));
      return stream(
        STARTED,
        sse('custom', { kind: 'progress', steps }, 2),
        new Promise<void>(resolve => (next = resolve)),
        sse('values', { messages: [human, answer] }, 3),
        sse('end', { status: 'success' }, 4),
      )(init);
    };
    renderApp();
    await ask();
    expect(await screen.findByText('Looking up data')).toHaveTextContent('In progress: Looking up data');
    expect(body).toMatchObject({
      context: { cards: ['insufficient_balance', 'deposit_address', 'token_price', 'exchanges', 'realms', 'input_request', 'schedule', 'balance_shortfall', 'verification_stopped', 'alternatives', 'next_actions'] },
      stream_mode: ['values', 'messages-tuple', 'custom'],
    });
    await act(async () => next());
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
    expect(screen.queryByText('Looking up data')).toBeNull();
  });

  it('gives the request back when the restated one is edited', async () => {
    enable();
    replies['POST /threads/t1/runs/stream'] = stream(
      STARTED,
      sse('custom', {
        kind: 'progress',
        understood: 'send 5 GNOT to a friend',
        steps: [{ id: 'recipient', title: 'Searching your history', status: 'active', detail: 'Looking in past transfers' }],
      }, 2),
      new Promise(() => undefined),
    );
    renderApp();
    await ask('send my friend five');
    expect(await screen.findByText('Looking in past transfers')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 1')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('send my friend five'));
  });

  describe('secrets in the input', () => {
    const PHRASE = `${'abandon '.repeat(11)}about`;
    const HASH = 'ab'.repeat(32);
    const CONFIRM = 'Send as transaction hash';
    const runs = (): string[] => calls.filter(call => call === 'POST /threads' || call.includes('/runs'));
    const captured = (): string[] => {
      const sent: string[] = [];
      replies['POST /threads/t1/runs/stream'] = (init) => {
        sent.push((JSON.parse(String(init.body)) as { input: { messages: { content: string }[] } }).input.messages[0].content);
        return stream(STARTED, FINISHED)(init);
      };
      return sent;
    };
    const open = async (screenPath: string): Promise<HTMLElement> => {
      enable();
      renderApp(screenPath);
      if (screenPath !== RoutePath.Wallet) await screen.findByText('smart contract');
      return screen.findByRole('textbox', { name: 'Message Adena AI' });
    };
    const type = (input: HTMLElement, value: string): void => {
      fireEvent.change(input, { target: { value } });
    };
    const enter = (input: HTMLElement): void => {
      fireEvent.keyDown(input, { key: 'Enter' });
    };

    describe.each([['the home', RoutePath.Wallet], ['a chat', '/ai/chat/t1']])('of %s', (_, screenPath) => {
      it('keeps a seed phrase and says why it is not sent', async () => {
        const input = await open(screenPath);
        type(input, PHRASE);
        enter(input);
        expect(screen.getByRole('alert')).toHaveTextContent('This is a seed phrase. Never share it, not even with the AI.');
        expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: CONFIRM })).toBeNull();
        expect(input).toHaveValue(PHRASE);
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(runs()).toEqual([]);
        type(input, 'What is Gno?');
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('sends 64 hex characters only after one confirmation', async () => {
        const input = await open(screenPath);
        const sent = captured();
        type(input, HASH);
        enter(input);
        enter(input);
        expect(screen.getByRole('alert')).toHaveTextContent('This looks like a private key.');
        expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
        expect(input).toHaveValue(HASH);
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(runs()).toEqual([]);

        fireEvent.click(screen.getByRole('button', { name: CONFIRM }));
        if (screenPath !== RoutePath.Wallet) expect(input).toHaveFocus();
        await waitFor(() => expect(sent).toEqual([HASH]));
        await screen.findByText('smart contract');
        expect(screen.queryByRole('button', { name: CONFIRM })).toBeNull();
      });
    });

    it('asks again once the text changes', async () => {
      const input = await open('/ai/chat/t1');
      const sent = captured();
      type(input, HASH);
      type(input, `what is ${HASH}`);
      enter(input);
      expect(screen.getByRole('button', { name: CONFIRM })).toBeEnabled();
      expect(sent).toEqual([]);
    });

    it('holds back a seed phrase recalled as the last request', async () => {
      replies['GET /threads/t1/state'] = json({ values: { messages: [{ ...human, content: PHRASE }, answer] } });
      const input = await open('/ai/chat/t1');
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(input).toHaveValue(PHRASE);
      enter(input);
      expect(screen.getByRole('alert')).toHaveTextContent('This is a seed phrase');
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(runs()).toEqual([]);
    });
  });

  describe('answer cards', () => {
    const openWith = async (artifact: object): Promise<void> => {
      enable();
      const tool = { type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact: { chain_id: 'onyx-1', ...artifact } };
      replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, answer] } });
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
    };
    const REALM = 'gno.land/r/gnoswap/router';
    const realms = { kind: 'realms', items: [{ path: REALM, app: null }], not_found: ['gno.land/r/demo/missing'] };

    it('asks a new question with the full path of a chosen realm', async () => {
      await openWith(realms);
      expect(screen.getByText('gno.land/r/demo/missing').closest('button, a')).toBeNull();
      let body: unknown;
      replies['POST /threads/t1/runs/stream'] = (init) => {
        body = JSON.parse(String(init.body));
        return stream(STARTED, FINISHED)(init);
      };
      fireEvent.click(screen.getByText(REALM));
      await waitFor(() => expect(JSON.stringify(body)).toContain(`Use ${REALM}`));
    });

    it('takes a realm that is not in the list', async () => {
      await openWith(realms);
      const sent: string[] = [];
      replies['POST /threads/t1/runs/stream'] = (init) => {
        sent.push(String(init.body));
        return stream(STARTED, FINISHED)(init);
      };
      const input = screen.getByLabelText('Your own answer: Realm');
      fireEvent.change(input, { target: { value: `${'abandon '.repeat(11)}about` } });
      expect(screen.getByRole('alert')).toHaveTextContent('This is a seed phrase');
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      fireEvent.change(input, { target: { value: 'gno.land/r/demo/other' } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await waitFor(() => expect(sent.join()).toContain('Use gno.land/r/demo/other'));
    });

    it.each([
      ['a realm', realms, 'Your own answer: Realm', 'gno.land/r/demo/other'],
      ['a form', {
        kind: 'input_request',
        question: 'Which token?',
        request: 'Show the price',
        fields: [{ type: 'text', label: 'Token', unit: null, options: [] }],
      }, 'Token', 'FOO'],
    ])('gives a refused answer back to %s, beside what is typed in the chat', async (_, card, label, value) => {
      await openWith(card);
      let refuse = (): void => undefined;
      const waiting = new Promise<void>(resolve => (refuse = resolve));
      replies['POST /threads/t1/runs/stream'] = async init => waiting.then(() => json({}, 422)(init));
      const composer = screen.getByPlaceholderText('Ask a follow-up');
      fireEvent.change(composer, { target: { value: 'another question' } });
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
      await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
      await act(async () => refuse());
      await screen.findByRole('alert');
      expect(screen.getByLabelText(label)).toHaveValue(value);
      expect(composer).toHaveValue('another question');
    });

    describe('a form', () => {
      const amount = { type: 'amount', label: 'Amount', unit: 'GNOT', options: [] };
      const option = (label: string, value = label): object => ({ label, value, description: null });
      const choice = { type: 'choice', label: 'Next', unit: null, options: [option('Balance', 'Show my balance'), option('Price')] };
      const openForm = async (fields: object[], request: string | null, shows = 'How much?'): Promise<string[]> => {
        const sent: string[] = [];
        enable();
        const form = { chain_id: 'onyx-1', kind: 'input_request', question: 'How much?', request, fields };
        const tool = { type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact: form };
        replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, { ...answer, content: 'How much?' }] } });
        replies['POST /threads/t1/runs/stream'] = (init) => {
          sent.push((JSON.parse(String(init.body)) as { input: { messages: { content: string }[] } }).input.messages[0].content);
          return stream(STARTED, new Promise(() => undefined))(init);
        };
        renderApp('/ai/chat/t1');
        await screen.findByText(shows);
        return sent;
      };

      it('sends a hash the AI offered as a choice, without asking about it', async () => {
        const hash = 'ab'.repeat(32);
        const offered = { type: 'choice', label: 'Transaction', unit: null, options: [option('The last one', hash), option('Price')] };
        const sent = await openForm([offered], null);
        fireEvent.click(screen.getByText('The last one'));
        await waitFor(() => expect(sent).toEqual([hash]));
      });

      it('sends the amount with the pending request', async () => {
        const sent = await openForm([amount], `Send GNOT to ${OTHER}`);
        expect(screen.getByText(`Send GNOT to ${OTHER}`)).toBeInTheDocument();
        const input = screen.getByLabelText(/^Amount/);
        const button = screen.getByRole('button', { name: 'Continue' });
        for (const [text, error] of [['1,5', /number above 0/], ['0.1234567', /up to 6 decimals/]] as const) {
          fireEvent.change(input, { target: { value: text } });
          fireEvent.blur(input);
          expect(screen.getByText(error)).toBeInTheDocument();
          expect(button).toBeDisabled();
        }
        fireEvent.change(input, { target: { value: '1.234' } });
        fireEvent.click(button);
        await waitFor(() => expect(sent).toEqual([`Send GNOT to ${OTHER}\n\nAmount: 1.2340 GNOT`]));
        // Answered, so it cannot be sent again.
        expect(screen.getByText('How much?')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
      });

      it.each([
        ['1.234', `Send GNOT to ${OTHER}\n\nAmount: 1.2340 GNOT`],
        [' 5 gnot ', `Send GNOT to ${OTHER}\n\nAmount: 5 GNOT`],
        ['not now', 'not now'],
        ['0.1234567', '0.1234567'],
      ])('takes an amount typed in the chat as its answer: %s', async (typed, expected) => {
        const sent = await openForm([amount], `Send GNOT to ${OTHER}`);
        const composer = screen.getByPlaceholderText('Ask a follow-up');
        fireEvent.change(composer, { target: { value: typed } });
        fireEvent.keyDown(composer, { key: 'Enter' });
        await waitFor(() => expect(sent).toEqual([expected.trim()]));
      });

      it('gives a refused amount back as it was typed, still answering the form', async () => {
        const sent = await openForm([amount], `Send GNOT to ${OTHER}`);
        const accept = replies['POST /threads/t1/runs/stream'];
        replies['POST /threads/t1/runs/stream'] = json({}, 422);
        const composer = screen.getByPlaceholderText('Ask a follow-up');
        fireEvent.change(composer, { target: { value: '1.234' } });
        fireEvent.keyDown(composer, { key: 'Enter' });
        await waitFor(() => expect(composer).toHaveValue('1.234'));
        replies['POST /threads/t1/runs/stream'] = accept;
        fireEvent.keyDown(composer, { key: 'Enter' });
        await waitFor(() => expect(sent).toEqual([`Send GNOT to ${OTHER}\n\nAmount: 1.2340 GNOT`]));
      });

      it('says why a saved request with a seed phrase is not sent, and keeps what is typed', async () => {
        const sent = await openForm([amount], `Restore ${'abandon '.repeat(11)}about`);
        const composer = screen.getByPlaceholderText('Ask a follow-up');
        fireEvent.change(composer, { target: { value: 'half a draft' } });
        fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '5' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        expect(screen.getByRole('alert')).toHaveTextContent('This request holds a seed phrase, so it was not sent.');
        expect(composer).toHaveValue('half a draft');
        expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(sent).toEqual([]);

        fireEvent.keyDown(composer, { key: 'Enter' });
        await waitFor(() => expect(sent).toEqual(['half a draft']));
        expect(screen.queryByText(/This request holds a seed phrase/)).toBeNull();
      });

      it('never sends a seed phrase', async () => {
        const seed = `${'abandon '.repeat(11)}about`;
        const text = { type: 'text', label: 'Recovery phrase', unit: null, options: [] };
        await openForm([text], 'Restore my wallet');
        expect(screen.getByText(/Never enter a seed phrase, private key or password/)).toBeInTheDocument();
        const input = screen.getByLabelText(/^Recovery phrase/);
        for (const answer of [seed, `  ${seed.toUpperCase().replace(/ /g, '\t')} `, seed.replace(/ /g, ', '), `my seed is ${seed}`, `${seed} thanks`]) {
          fireEvent.change(input, { target: { value: answer } });
          fireEvent.blur(input);
          expect(screen.getByRole('alert')).toHaveTextContent('This is a seed phrase');
          expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
        }
        fireEvent.change(input, { target: { value: 'about the wallet I made last year' } });
        expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
      });

      it.each([
        ['that is sent at once', false],
        ['beside another field', true],
      ])('never sends a seed phrase from a choice %s', async (_name, withAmount) => {
        const seed = `${'abandon '.repeat(11)}about`;
        const seedChoice = { ...choice, options: [option('Use this', seed), option('Price')] };
        const sent = await openForm(withAmount ? [seedChoice, amount] : [seedChoice], withAmount ? 'Go on' : null);
        if (withAmount) fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '1' } });
        fireEvent.click(screen.getByText('Use this'));
        expect(await screen.findByRole('alert')).toHaveTextContent('This is a seed phrase');
        if (withAmount) expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
        else expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
        expect(sent).toEqual([]);
      });

      it('never sends a seed phrase split over fields', async () => {
        const field = (label: string): object => ({ type: 'text', label, unit: null, options: [] });
        const sent = await openForm([field('First'), amount, field('Second')], 'Restore my wallet');
        const type = (label: RegExp, value: string): boolean =>
          fireEvent.change(screen.getByLabelText(label), { target: { value } });
        type(/^First/, 'abandon '.repeat(6));
        type(/^Amount/, '1');
        type(/^Second/, `${'abandon '.repeat(5)}about`);
        expect(screen.getByRole('alert')).toHaveTextContent('This is a seed phrase');
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
        expect(sent).toEqual([]);
        type(/^Second/, 'nothing');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
      });

      it('never sends a private key', async () => {
        await openForm([{ type: 'text', label: 'Key', unit: null, options: [] }], 'Restore my wallet');
        const input = screen.getByLabelText(/^Key/);
        fireEvent.change(input, { target: { value: `0x${'ab'.repeat(32)}` } });
        fireEvent.blur(input);
        expect(screen.getByRole('alert')).toHaveTextContent('looks like a private key');
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      });

      it('sends a transaction hash the AI offers, but not one that is typed', async () => {
        const hash = 'ab'.repeat(32);
        const sent = await openForm([{ ...choice, options: [option('The first one', hash), option('Price')] }], null);
        fireEvent.change(screen.getByLabelText('Your own answer: Next'), { target: { value: `0x${hash}` } });
        expect(screen.getByRole('alert')).toHaveTextContent('looks like a private key');
        fireEvent.click(screen.getByText('The first one'));
        await waitFor(() => expect(sent).toEqual([hash]));
      });

      it('shows the label of an only choice that completes a request', async () => {
        const sent = await openForm([choice], 'Send 1 GNOT');
        expect(screen.getByText('Next')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Price'));
        await waitFor(() => expect(sent).toEqual(['Send 1 GNOT\n\nNext: Price']));
      });

      it('refuses an address that is not valid', async () => {
        await openForm([{ type: 'address', label: 'To', unit: null, options: [] }], 'Send 1 GNOT');
        fireEvent.change(screen.getByLabelText(/^To/), { target: { value: 'g1typo' } });
        fireEvent.blur(screen.getByLabelText(/^To/));
        expect(screen.getByText('This is not a valid Gno.land address.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      });

      it('shows what an option sends and sends it at once', async () => {
        const sent = await openForm([choice], null);
        fireEvent.click(screen.getByText('Show my balance'));
        await waitFor(() => expect(sent).toEqual(['Show my balance']));
      });

      it('takes another answer than the options', async () => {
        const sent = await openForm([choice], null);
        fireEvent.change(screen.getByLabelText('Your own answer: Next'), { target: { value: 'Swap 1 GNOT for GNS' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(sent).toEqual(['Swap 1 GNOT for GNS']));
      });

      it.each([['a choice between requests', null], ['a choice that completes one', 'Send 1 GNOT']])(
        'shows its own input at once for %s',
        async (_, request) => {
          await openForm([choice], request);
          expect(screen.getByText('Or type your own answer')).toBeVisible();
          expect(screen.getByLabelText('Your own answer: Next')).toBeEnabled();
        },
      );

      it('keeps either the option or the typed answer', async () => {
        await openForm([choice, amount], 'Go on');
        const own = screen.getByLabelText('Your own answer: Next');
        const option = screen.getByRole('button', { name: 'Price' });
        fireEvent.click(option);
        expect(option).toHaveAttribute('aria-pressed', 'true');
        fireEvent.change(own, { target: { value: 'Price' } });
        expect(option).toHaveAttribute('aria-pressed', 'false');
        fireEvent.click(option);
        expect(own).toHaveValue('');
      });

      it('still shows the chosen option after a refused answer', async () => {
        await openForm([choice, amount], 'Do it');
        replies['POST /threads/t1/runs/stream'] = json({}, 422);
        fireEvent.click(screen.getByRole('button', { name: /^Balance/ }));
        fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: '1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await screen.findByRole('alert');
        expect(screen.getByRole('button', { name: /^Balance/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByLabelText('Your own answer: Next')).toHaveValue('');
        expect(screen.getByLabelText(/^Amount/)).toHaveValue('1');
      });

      it('sends a chosen saved address at once, only once', async () => {
        const JIN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
        mocks.addressBook = [{ name: 'Jin', address: JIN }, { name: 'cosmos jin', address: 'atone1xyz' }];
        const sent = await openForm([{ type: 'address', label: 'To', unit: null, options: [] }], 'Send 1 GNOT to jim');
        expect(await screen.findByText('Did you mean one of these?')).toBeInTheDocument();
        expect(screen.queryByText('cosmos jin')).toBeNull();
        expect(screen.getByLabelText(/^To/)).toHaveValue('');
        const candidate = screen.getByText(JIN);
        fireEvent.click(candidate);
        fireEvent.click(candidate);
        await waitFor(() => expect(sent).toEqual([`Send 1 GNOT to jim\n\nTo: ${JIN}`]));
        // Both taps were handled before the chat started to answer.
        expect(sent).toHaveLength(1);
        expect(screen.getByRole('textbox')).toHaveValue('');
      });

      it('only fills in the address of a form that asks for more', async () => {
        const JIN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
        mocks.addressBook = [{ name: 'Jin', address: JIN }];
        const to = { type: 'address', label: 'To', unit: null, options: [] };
        const sent = await openForm([to, amount], 'Send to jin');
        fireEvent.click(await screen.findByText(JIN));
        expect(screen.getByLabelText(/^To/)).toHaveValue(JIN);
        expect(sent).toEqual([]);
      });

      it('sends a typed address only with its button', async () => {
        const JIN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
        const sent = await openForm([{ type: 'address', label: 'To', unit: null, options: [] }], 'Send 1 GNOT');
        fireEvent.change(screen.getByLabelText(/^To/), { target: { value: JIN } });
        expect(sent).toEqual([]);
        fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
        await waitFor(() => expect(sent).toEqual([`Send 1 GNOT\n\nTo: ${JIN}`]));
      });

      describe('the recipients sent to before', () => {
        const JIN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
        const PAID = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
        const field = { type: 'address', label: 'Recipient', unit: null, options: [], name: 'Jin' };
        const send = (originTo: string, date: string, patch: object = {}): object => ({
          hash: `${originTo}${date}`,
          type: 'TRANSFER',
          typeName: 'Send',
          title: 'Send',
          status: 'SUCCESS',
          amount: { value: '1', denom: 'ugnot' },
          originFrom: OWNER,
          originTo,
          date,
          ...patch,
        });
        const year = new Date().getFullYear();
        const paid = [send(PAID, `${year}-12-18 10:00:00`), send(PAID, `${year}-12-02 10:00:00`)];

        it('offers them in full, the saved name first, and says no one has the name', async () => {
          mocks.history.mockResolvedValue({ page: { hasNext: false, cursor: null }, transactions: paid });
          mocks.addressBook = [{ name: 'Bob', address: JIN }];
          const sent = await openForm([field], 'Send 50 GNOT', 'No one named Jin here.');
          // These words take the place of the question.
          expect(screen.queryByText('How much?')).toBeNull();
          expect(screen.getByText('Pick the closest match to continue.')).toBeInTheDocument();
          expect(await screen.findByText('Sent 2 times · last on Dec 18')).toBeInTheDocument();
          const options = screen.getAllByText(/^g1/).map(node => node.textContent);
          expect(options).toEqual([PAID, JIN]);
          fireEvent.click(screen.getByText(PAID));
          await waitFor(() => expect(sent).toEqual([`Send 50 GNOT\n\nRecipient: ${PAID}`]));
        });

        it('says nothing of the name when it is saved', async () => {
          mocks.history.mockResolvedValue({ page: { hasNext: true, cursor: 'next' }, transactions: paid });
          mocks.addressBook = [{ name: 'jin', address: JIN }];
          await openForm([field], 'Send 50 GNOT');
          expect(await screen.findByText('Did you mean one of these?')).toBeInTheDocument();
          expect(await screen.findByText('Sent 2 times recently · last on Dec 18')).toBeInTheDocument();
          expect(screen.queryByText(/No one named/)).toBeNull();
          expect(screen.getAllByText(/^g1/).map(node => node.textContent)).toEqual([JIN, PAID]);
        });

        it('says nothing of the name while the address book cannot be read', async () => {
          mocks.history.mockResolvedValue({ page: { hasNext: false, cursor: null }, transactions: paid });
          mocks.addressBookError = new Error('The stored address book cannot be read (key)');
          await openForm([field], 'Send 50 GNOT');
          expect(await screen.findByText('Sent 2 times · last on Dec 18')).toBeInTheDocument();
          expect(screen.queryByText(/No one named/)).toBeNull();
          expect(screen.getAllByText(/^g1/).map(node => node.textContent)).toEqual([PAID]);
        });

        it.each([
          ['received', { originFrom: OTHER, originTo: OWNER }],
          ['of a token', { isTokenTransfer: true }],
          ['of another coin', { amount: { value: '1', denom: 'gno.land/r/demo/foo' } }],
          ['failed', { status: 'FAIL' }],
          ['from another account', { originFrom: OTHER }],
        ])('offers nobody from a send that is %s', async (_, patch) => {
          mocks.history.mockResolvedValue(
            { page: { hasNext: false, cursor: null }, transactions: [send(PAID, `${year}-12-18 10:00:00`, patch)] },
          );
          await openForm([field], 'Send 50 GNOT');
          await act(async () => undefined);
          expect(screen.queryByText(PAID)).toBeNull();
          expect(screen.queryByText(/No one named/)).toBeNull();
        });
      });

      it('sends nothing without requests left', async () => {
        replies['GET /me/run-limits'] = limitsOf(0);
        const sent = await openForm([choice], null);
        await screen.findByText(/No free requests left/);
        fireEvent.click(screen.getByText('Show my balance'));
        expect(sent).toEqual([]);
      });
    });

    it('says what is missing without a way to sign', async () => {
      await openWith({
        kind: 'insufficient_balance',
        account: OWNER,
        required_ugnot: '5000000',
        available_ugnot: '1200000',
        shortfall_ugnot: '3800000',
      });
      expect(screen.getByText('3.8 GNOT')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /sign/ })).toBeNull();
    });

    it('marks an old price of a token and shows its path', async () => {
      await openWith({
        kind: 'token_price',
        asset: 'gno.land/r/x/gns.GNS',
        symbol: 'GNS',
        currency: 'USD',
        price: '0.00000012345',
        price_at: null,
        change_24h_percent: null,
        stale: true,
        provider: 'GnoSwap',
        source_chain: 'onyx-1',
      });
      expect(screen.getByText('$0.0000001235')).toBeInTheDocument();
      expect(screen.getByText('gno.land/r/x/gns.GNS')).toBeInTheDocument();
      expect(screen.getByText('This price may be out of date.')).toBeInTheDocument();
    });

    it('opens an exchange and names the network it sells for', async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      await openWith({ kind: 'exchanges', source_chain: 'gnoland-1', items: [{ name: 'KuCoin', url: 'https://www.kucoin.com/x' }] });
      expect(screen.getByText(/GNOT of gnoland-1/)).toBeInTheDocument();
      fireEvent.click(screen.getByText('KuCoin'));
      expect(open).toHaveBeenCalledWith('https://www.kucoin.com/x', '_blank', 'noopener,noreferrer');
      open.mockRestore();
    });

    it.each([
      ['a later kind', { ...realms, kind: 'chart' }],
      ['another chain', { ...realms, chain_id: 'gnoland-1' }],
      ['another server', { structured_content: { ...realms, chain_id: 'onyx-1' } }],
    ])('shows only the text for a card of %s', async (_, artifact) => {
      await openWith(artifact);
      expect(screen.queryByText(REALM)).toBeNull();
    });
  });

  it('keeps a refused text above what was typed meanwhile', async () => {
    enable();
    renderApp('/ai/chat/t1');
    await screen.findByText('smart contract');
    let refuse = (): void => undefined;
    const waiting = new Promise<void>(resolve => (refuse = resolve));
    replies['GET /threads/t1'] = async init => waiting.then(() => json({}, 404)(init));
    await ask('first');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'second' } });
    await act(async () => refuse());
    await screen.findByRole('alert');
    expect(screen.getByRole('textbox')).toHaveValue('first\n\nsecond');
  });

  it('leads from a deleted chat to a new one and keeps the text', async () => {
    enable();
    renderApp('/ai/chat/t1');
    await screen.findByText('smart contract');
    replies['GET /threads/t1'] = json({}, 404);
    await ask('And Gno.land?');
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer exists');
    expect(count('POST /threads/t1/runs/stream')).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Start a new chat' }));
    await waitFor(() => expect(path).toBe('/ai/chat'));
    expect(screen.getByRole('textbox')).toHaveValue('And Gno.land?');
    expect(screen.queryByText('smart contract')).toBeNull();
  });

  it('keeps a chat whose run is refused with 404', async () => {
    enable();
    renderApp('/ai/chat/t1');
    await screen.findByText('smart contract');
    // The service also answers 404 when its assistant or graph is missing.
    replies['POST /threads/t1/runs/stream'] = json({}, 404);
    await ask('And Gno.land?');
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    expect(screen.queryByRole('button', { name: 'Start a new chat' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload chat' })).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('And Gno.land?');
    expect(screen.getByText('smart contract')).toBeInTheDocument();
    const lastChats = [...areas.local].filter(([name]) => name.startsWith('ADENA_AI_LAST_CHAT:'));
    expect(lastChats.map(([, threadId]) => threadId)).toEqual(['t1']);
  });

  it('does not call a chat deleted when only its answer stream is gone', async () => {
    enable();
    renderApp('/ai/chat/t1');
    await screen.findByText('smart contract');
    replies['POST /threads/t1/runs/stream'] = stream(STARTED);
    replies['GET /threads/t1/runs/run-1/stream'] = json({}, 404);
    replies['GET /threads/t1/runs'] = json([]);
    await ask('And Gno.land?');
    expect(await screen.findByRole('alert')).toHaveTextContent('may have been sent');
    expect(screen.queryByRole('button', { name: 'Start a new chat' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Reload chat' })).toBeInTheDocument();
  });

  it.each([
    ['typed on', 'And Gno.land? Briefly', 'And Gno.land?\n\nAnd Gno.land? Briefly', false],
    ['recalled with arrow up and edited', ' Briefly', 'And Gno.land? Briefly', true],
  ])('keeps a refused message beside a draft %s', async (_name, typed, expected, recall) => {
    enable();
    renderApp('/ai/chat/t1');
    await screen.findByText('smart contract');
    let refuse = (): void => undefined;
    const waiting = new Promise<void>(resolve => (refuse = resolve));
    replies['POST /threads/t1/runs/stream'] = async (init) => {
      await waiting;
      return json({}, 429)(init);
    };
    await ask('And Gno.land?');
    const input = screen.getByRole('textbox');
    if (recall) {
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(input).toHaveValue('And Gno.land?');
      fireEvent.change(input, { target: { value: `And Gno.land?${typed}` } });
    }
    else {
      fireEvent.change(input, { target: { value: typed } });
    }
    await act(async () => refuse());
    await screen.findByRole('alert');
    expect(input).toHaveValue(expected);
  });

  it('keeps a refused message when the recalled draft was cleared and typed again', async () => {
    enable();
    renderApp('/ai/chat/t1');
    await screen.findByText('smart contract');
    let refuse = (): void => undefined;
    const waiting = new Promise<void>(resolve => (refuse = resolve));
    replies['POST /threads/t1/runs/stream'] = async (init) => {
      await waiting;
      return json({}, 429)(init);
    };
    await ask('And Gno.land?');
    const input = screen.getByRole('textbox');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.change(input, { target: { value: 'And Gno.land? Briefly' } });
    await act(async () => refuse());
    await screen.findByRole('alert');
    expect(input).toHaveValue('And Gno.land?\n\nAnd Gno.land? Briefly');
  });

  it('continues an unfinished answer after the popup was closed', async () => {
    enable();
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise(() => undefined));
    const { unmount } = renderApp();
    await ask();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled());
    unmount();

    replies['GET /threads/t1/runs/run-1/stream'] = stream(STARTED, FINISHED);
    renderApp();
    // The home follows the answer itself and stays the way to it.
    await waitFor(() => expect(count('GET /threads/t1/runs/run-1/stream')).toBe(1));
    expect(await screen.findByText('Answer ready')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Resume'));
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
    expect(count('POST /threads/t1/runs/stream')).toBe(1);
  });

  it('cancels an unfinished answer when it is dismissed', async () => {
    enable();
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise(() => undefined));
    replies['POST /threads/t1/runs/run-1/cancel'] = json({});
    const { unmount } = renderApp();
    await ask();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Working')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByText('Resume')).toBeNull());
    expect(count('POST /threads/t1/runs/run-1/cancel')).toBe(1);
    unmount();

    calls = [];
    renderApp();
    await waitFor(() => expect(count('GET /me/run-limits')).toBe(1));
    expect(count('GET /threads/t1/state')).toBe(0);
  });

  it('says so when a dismissed answer could not be cancelled', async () => {
    enable();
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise(() => undefined));
    replies['POST /threads/t1/runs/run-1/cancel'] = json({}, 503);
    renderApp();
    await ask();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('Couldn’t stop')).toBeInTheDocument();
    expect(screen.getByText('Resume')).toBeInTheDocument();
  });

  it('says so when a chat that gave up on its answer could not be cancelled', async () => {
    enable();
    let drop = (): void => undefined;
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise<void>(resolve => (drop = resolve)));
    // Nothing of the run can be reached, so the chat stops waiting and so does Dismiss.
    replies['GET /threads/t1/runs/run-1/stream'] = json({}, 403);
    replies['GET /threads/t1/runs'] = json({}, 403);
    replies['POST /threads/t1/runs/run-1/cancel'] = json({}, 503);
    renderApp();
    await ask();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Working')).toBeInTheDocument();
    await act(async () => drop());
    expect(await screen.findByText('Not finished', {}, { timeout: 3000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByText('Couldn’t stop')).toBeInTheDocument();
  });

  it('keeps the text when the request limit is reached', async () => {
    enable();
    replies['POST /threads/t1/runs/stream'] = json({}, 429);
    renderApp();
    await ask();
    expect(await screen.findByRole('alert')).toHaveTextContent('request limit');
    expect(screen.getByRole('textbox')).toHaveValue('What is Gno?');
  });

  it('leaves the chat and drops its answer when the account changes', async () => {
    enable();
    let finish = (): void => undefined;
    replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise<void>(resolve => (finish = resolve)), FINISHED);
    const { update } = renderApp();
    await ask();
    await waitFor(() => expect(path).toBe('/ai/chat/t1'));

    mocks.account = accountOf('HD_WALLET', OTHER);
    update();
    await waitFor(() => expect(path).toBe(RoutePath.Wallet));
    await act(async () => finish());
    expect(screen.queryByText('smart contract')).toBeNull();
    expect(screen.queryByText('Resume')).toBeNull();
  });

  it('does not store a token when the wallet locks during sign-in', async () => {
    enable();
    let verify = (): void => undefined;
    const waiting = new Promise<void>(resolve => (verify = resolve));
    const verified = replies['POST /auth/verify'];
    replies['POST /auth/verify'] = async init => waiting.then(() => verified(init));
    renderApp();
    await ask();
    await waitFor(() => expect(count('POST /auth/verify')).toBe(1));
    await act(() => chrome.storage.session.remove('ENCRYPTED_PASSWORD'));
    await act(async () => verify());
    expect([...areas.session.keys()]).toEqual([]);
    expect(count('POST /threads')).toBe(0);
  });

  it('calls nothing after the wallet was locked with an AI screen open', async () => {
    enable();
    replies['POST /threads/search'] = json([]);
    renderApp(RoutePath.AiHistory);
    await screen.findByText('No chats yet.');
    calls.length = 0;
    await act(() => chrome.storage.session.remove('ENCRYPTED_PASSWORD'));
    await waitFor(() => expect(path).toBe(RoutePath.Wallet));
    expect(calls).toEqual([]);
    expect([...areas.session.keys()]).toEqual([]);
    await act(() => chrome.storage.session.set({ ENCRYPTED_PASSWORD: 'x' }));
    await ask();
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
  });

  it('forgets the sign-in when Firefox data consent is withdrawn', async () => {
    enable();
    let granted = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];
    let withdraw = (_removed: object): void => undefined;
    vi.stubGlobal('browser', {
      permissions: {
        getAll: async () => ({ data_collection: granted }),
        onRemoved: { addListener: (listener: typeof withdraw) => (withdraw = listener), removeListener: vi.fn() },
      },
    });
    renderApp();
    await ask();
    await screen.findByText('smart contract');
    expect([...areas.session.keys()]).toHaveLength(2);
    granted = [];
    await act(async () => withdraw({ data_collection: ['locationInfo'] }));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    await waitFor(() => expect([...areas.session.keys()]).toEqual(['ENCRYPTED_PASSWORD']));
    vi.unstubAllGlobals();
  });

  it('calls and signs nothing when Firefox consent was withdrawn while the popup was closed', async () => {
    enable();
    let answerPermission = (_value: { data_collection: string[] }): void => undefined;
    vi.stubGlobal('browser', {
      permissions: {
        getAll: () => new Promise(resolve => (answerPermission = resolve)),
        onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    });
    renderApp();
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(screen.queryByRole('textbox')).toBeNull();
    await act(async () => answerPermission({ data_collection: [] }));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(areas.local.get('ADENA_LABS_AI_ENABLED')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('sends no sign-in proof once Firefox consent is taken back while it is signed', async () => {
    enable();
    let granted = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];
    // No removal event, so only the check before the proof leaves can stop it.
    vi.stubGlobal('browser', { permissions: { getAll: async () => ({ data_collection: granted }) } });
    mocks.sign.mockImplementation(async () => {
      granted = [];
      return { signed: {}, signature: { pubKey: {}, signature: 's' } };
    });
    renderApp();
    await waitFor(() => expect(mocks.sign).toHaveBeenCalled());
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(count('POST /auth/verify')).toBe(0);
    expect([...areas.session.keys()]).toEqual(['ENCRYPTED_PASSWORD']);
    vi.unstubAllGlobals();
  });

  it('aborts a sign-in under way as soon as Firefox removes a permission', async () => {
    enable();
    let removed = false;
    let withdraw = (_removed: object): void => undefined;
    vi.stubGlobal('browser', {
      permissions: {
        // No answer after the removal, so only the event itself can stop the sign-in.
        getAll: () => removed
          ? new Promise(() => undefined)
          : Promise.resolve({ data_collection: ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'] }),
        onRemoved: { addListener: (listener: typeof withdraw) => (withdraw = listener), removeListener: vi.fn() },
      },
    });
    let signal: AbortSignal | null | undefined;
    replies['POST /auth/verify'] = (init) => {
      signal = init.signal;
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    };
    renderApp();
    await waitFor(() => expect(signal).toBeDefined());
    expect(signal?.aborted).toBe(false);
    removed = true;
    await act(async () => withdraw({ data_collection: ['locationInfo'] }));
    expect(signal?.aborted).toBe(true);
    vi.unstubAllGlobals();
  });

  it.each([
    ['with a sign-in token', false],
    ['without one', true],
  ])('holds back a request started while Firefox permissions are read again, %s', async (_name, forgetToken) => {
    enable();
    let removed = false;
    let withdraw = (_removed: object): void => undefined;
    const answers: ((value: { data_collection: string[] }) => void)[] = [];
    vi.stubGlobal('browser', {
      permissions: {
        getAll: () => removed
          ? new Promise(resolve => answers.push(resolve))
          : Promise.resolve({ data_collection: ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'] }),
        onRemoved: { addListener: (listener: typeof withdraw) => (withdraw = listener), removeListener: vi.fn() },
      },
    });
    renderApp();
    await waitFor(() => expect(count('GET /me/run-limits')).toBe(1));
    removed = true;
    await act(async () => withdraw({ data_collection: ['locationInfo'] }));
    if (forgetToken) {
      [...areas.session.keys()].filter(key => key.startsWith('ADENA_AI_TOKEN:'))
        .forEach(key => areas.session.delete(key));
    }
    calls = [];
    await ask();
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(calls).toEqual([]);
    await act(async () => answers.forEach(answer => answer({ data_collection: [] })));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(calls).toEqual([]);
    vi.unstubAllGlobals();
  });

  it('leaves a sign-in under way alone when another permission is removed', async () => {
    enable();
    let remove = (_removed: object): void => undefined;
    vi.stubGlobal('browser', {
      permissions: {
        getAll: async () => ({ data_collection: ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'] }),
        onRemoved: { addListener: (listener: typeof remove) => (remove = listener), removeListener: vi.fn() },
      },
    });
    let signal: AbortSignal | null | undefined;
    replies['POST /auth/verify'] = (init) => {
      signal = init.signal;
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    };
    renderApp();
    await waitFor(() => expect(signal).toBeDefined());
    await act(async () => remove({ permissions: ['nativeMessaging'], data_collection: [] }));
    expect(signal?.aborted).toBe(false);
    vi.unstubAllGlobals();
  });

  it('does not blame the Ledger when its sign-in is not sent for the consent', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    let granted = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];
    vi.stubGlobal('browser', { permissions: { getAll: async () => ({ data_collection: granted }) } });
    mocks.signWithLedger.mockImplementation(async () => {
      granted = [];
      return { signed: {}, signature: { pubKey: {}, signature: 's' } };
    });
    renderApp(RoutePath.AiHistory);
    fireEvent.click(await screen.findByText('Sign in with Ledger'));
    expect(await screen.findByText('You were signed out. Please try again.')).toBeInTheDocument();
    expect(count('POST /auth/verify')).toBe(0);
    vi.unstubAllGlobals();
  });

  it.each([
    ['taken back', true],
    ['never read', false],
  ])('frees the Ledger sign-in when the consent is %s after signing', async (_name, takenBack) => {
    enable();
    mocks.account = accountOf('LEDGER');
    let signed = false;
    let pending = false;
    let withdraw = (_removed: object): void => undefined;
    vi.stubGlobal('browser', {
      permissions: {
        getAll: () => {
          if (!signed) return Promise.resolve({ data_collection: ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'] });
          pending = true;
          return new Promise(() => undefined);
        },
        onRemoved: { addListener: (listener: typeof withdraw) => (withdraw = listener), removeListener: vi.fn() },
      },
    });
    mocks.signWithLedger.mockImplementation(async () => {
      signed = true;
      return { signed: {}, signature: { pubKey: {}, signature: 's' } };
    });
    renderApp(RoutePath.AiHistory);
    const button = await screen.findByText('Sign in with Ledger');
    if (!takenBack) vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    await waitFor(() => expect(pending).toBe(true));
    await act(async () => {
      if (takenBack) withdraw({ data_collection: ['locationInfo'] });
      else await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(await screen.findByText('You were signed out. Please try again.')).toBeInTheDocument();
    expect(screen.getByText('Sign in with Ledger')).toBeInTheDocument();
    expect(count('POST /auth/verify')).toBe(0);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks Firefox for its permission inside the click and stays off without it', async () => {
    enable([]);
    let granted: string[] = [];
    const request = vi.fn(async () => {
      granted = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];
      return true;
    }).mockResolvedValueOnce(false);
    vi.stubGlobal('browser', { permissions: { getAll: async () => ({ data_collection: granted }), request } });
    renderApp();
    const button = await screen.findByRole('button', { name: 'Turn on AI mode' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('alert')).toHaveTextContent('Firefox needs your permission');
    expect(areas.local.get('ADENA_AI_CONSENTS')).toEqual([]);
    fireEvent.click(button);
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(areas.local.get('ADENA_LABS_AI_ENABLED')).toBe(true);
    vi.unstubAllGlobals();
  });

  it.each(['AIRGAP', 'MULTISIG', 'SESSION'])('shows the wallet for a %s account and keeps the mode', async (type) => {
    enable();
    mocks.account = accountOf(type);
    renderApp();
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to AI mode' })).toBeDisabled();
    expect(areas.local.get('ADENA_AI_MODE')).toBe(true);
  });

  it('asks to change an unsupported network', async () => {
    enable();
    mocks.chainId = 'dev';
    renderApp();
    expect(await screen.findByText('Change network')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  const PROOF = { signed: {}, signature: { pubKey: {}, signature: 's' } };

  it.each([
    ['the wallet is locked', (): void => void areas.session.delete('ENCRYPTED_PASSWORD')],
    ['another account is selected', (): void => void (mocks.stored.accountId = 'other')],
    ['another network is selected', (): void => void (mocks.chainId = 'staging')],
  ])('signs no sign-in once %s while the challenge is fetched', async (_name, change) => {
    enable();
    let answerChallenge = (): void => undefined;
    const waiting = new Promise<void>(resolve => (answerChallenge = resolve));
    const challenge = replies['POST /auth/challenge'];
    replies['POST /auth/challenge'] = async init => waiting.then(() => challenge(init));
    renderApp();
    await waitFor(() => expect(count('POST /auth/challenge')).toBe(1));
    // Nothing tells this window, so only its own check can stop the sign-in.
    change();
    await act(async () => answerChallenge());
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(count('POST /auth/verify')).toBe(0);
  });

  it.each([
    ['the wallet is locked', (): void => void areas.session.delete('ENCRYPTED_PASSWORD')],
    ['another account is selected', (): void => void (mocks.stored.accountId = 'other')],
    ['another network is selected', (): void => void (mocks.chainId = 'staging')],
  ])('sends no sign-in proof once %s while it is signed', async (_name, change) => {
    enable();
    mocks.sign.mockImplementation(async () => {
      change();
      return PROOF;
    });
    renderApp();
    await waitFor(() => expect(mocks.sign).toHaveBeenCalled());
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(count('POST /auth/verify')).toBe(0);
    expect([...areas.session.keys()].filter(key => key.startsWith('ADENA_AI_TOKEN:'))).toEqual([]);
  });

  it('sends no proof when another account is selected while Firefox permissions are read for it', async () => {
    enable();
    let signed = false;
    let readsAfterSigning = 0;
    const granted = { data_collection: ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'] };
    vi.stubGlobal('browser', {
      permissions: {
        getAll: async () => {
          // The second read after signing is the one made for the proof request.
          if (signed && ++readsAfterSigning === 2) mocks.stored.accountId = 'other';
          return granted;
        },
      },
    });
    mocks.sign.mockImplementation(async () => {
      signed = true;
      return PROOF;
    });
    renderApp();
    await waitFor(() => expect(mocks.sign).toHaveBeenCalled());
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(count('POST /auth/verify')).toBe(0);
    vi.unstubAllGlobals();
  });

  /** A Ledger that runs the device checks, then the sign command of the Cosmos app. */
  const deviceWithSignCommand = (beforeCommand: () => void): ReturnType<typeof vi.fn> => {
    const send = vi.fn(async (..._apdu: unknown[]) => Buffer.alloc(0));
    mocks.openLedger.mockResolvedValue({ close: async () => undefined, send });
    mocks.signWithLedger.mockImplementation(async (transport: { send: typeof send }) => {
      await transport.send(0x55, 0x00, 0, 0, Buffer.alloc(0));
      // The first chunk only loads the path; the prompt comes with the last one.
      await transport.send(0x55, 0x02, 0, 0, Buffer.alloc(0));
      beforeCommand();
      await transport.send(0x55, 0x02, 2, 0, Buffer.alloc(0));
      return PROOF;
    });
    return send;
  };
  const lastSignChunks = (send: ReturnType<typeof vi.fn>): number =>
    send.mock.calls.filter(([, ins, p1]) => ins === 0x02 && p1 === 2).length;

  it('sends the Ledger no last sign chunk once another account is selected while it signs', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    const send = deviceWithSignCommand(() => void (mocks.stored.accountId = 'other'));
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Ledger' }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(lastSignChunks(send)).toBe(0);
    expect(count('POST /auth/verify')).toBe(0);
  });

  it('sends the Ledger its sign command while the account is still selected', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    const send = deviceWithSignCommand(() => undefined);
    renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Ledger' }));
    await waitFor(() => expect(count('POST /auth/verify')).toBe(1));
    expect(lastSignChunks(send)).toBe(1);
  });

  it('stops waiting for a Ledger that never opens and closes it if it does', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    let open = (_transport: object): void => undefined;
    mocks.openLedger.mockImplementation(() => new Promise(resolve => (open = resolve)));
    const close = vi.fn(async () => undefined);
    renderApp();
    const button = await screen.findByRole('button', { name: 'Sign in with Ledger' });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));

    expect(await screen.findByText('The sign-in was not confirmed on your Ledger.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Ledger' })).toBeEnabled();
    await act(async () => open({ close }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(mocks.signWithLedger).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  /** A device that stays taken until the prompt on it is answered, as a real transport does. */
  const holdDevice = (): { answer: () => void; close: ReturnType<typeof vi.fn> } => {
    let answer = (): void => undefined;
    const answered = new Promise<void>(resolve => (answer = resolve));
    let taken = false;
    const close = vi.fn(async () => {
      await answered;
      taken = false;
    });
    mocks.openLedger.mockImplementation(async () => {
      if (taken) throw new Error('The device is already open.');
      taken = true;
      return { close };
    });
    mocks.signWithLedger.mockImplementationOnce(async () => {
      await answered;
      return PROOF;
    });
    mocks.signWithLedger.mockImplementationOnce(async () => {
      close.mockImplementation(async () => void (taken = false));
      return PROOF;
    });
    return { answer: () => answer(), close };
  };

  const startDeviceSignIn = async (): Promise<ReturnType<typeof renderApp>> => {
    const app = renderApp();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Ledger' }));
    await waitFor(() => expect(mocks.signWithLedger).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Waiting...' })).toBeDisabled();
    return app;
  };

  it('leaves a Ledger sign-in to its account when another one is selected', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    const device = holdDevice();
    const { update } = await startDeviceSignIn();

    mocks.account = accountOf('LEDGER', OTHER);
    update();

    const button = await screen.findByRole('button', { name: 'Sign in with Ledger' });
    expect(button).toBeEnabled();
    expect(screen.queryByText('Confirm the sign-in on your Ledger.')).toBeNull();
    // Closed as soon as the prompt on it allows.
    expect(device.close).toHaveBeenCalledTimes(1);

    // Its own sign-in waits for the earlier prompt to be answered.
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Waiting...' })).toBeDisabled();
    await act(async () => device.answer());
    await waitFor(() => expect(count('POST /auth/verify')).toBe(1), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByText(/Ledger/)).toBeNull());
    expect(mocks.signWithLedger).toHaveBeenCalledTimes(2);
    expect(mocks.signWithLedger.mock.calls[1][1]).toBe(mocks.account);
  });

  it('keeps the device from a login that another account starts meanwhile', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    holdDevice();
    const { update } = await startDeviceSignIn();
    const challenges = count('POST /auth/challenge');
    // Its stored sign-in is refused by the service, so it logs in again by itself.
    const key = identityKey({ chainId: 'onyx-1', owner: OTHER, signer: OTHER });
    areas.session.set(`ADENA_AI_TOKEN:${key}`, { accessToken: 'old', expiresAt: Date.now() + 3_600_000 });
    replies['GET /me/run-limits'] = json({}, 401);

    mocks.account = accountOf('LEDGER', OTHER);
    update();

    await waitFor(() => expect(count('POST /auth/challenge')).toBeGreaterThan(challenges));
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(mocks.openLedger).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sign in with Ledger' })).toBeEnabled();
  });

  it('stops waiting for a device that an abandoned sign-in never releases', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    holdDevice();
    const { update } = await startDeviceSignIn();
    mocks.account = accountOf('LEDGER', OTHER);
    update();
    const button = await screen.findByRole('button', { name: 'Sign in with Ledger' });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    // Unplugged: the earlier prompt is never answered, so the device is never freed.
    await act(async () => void (await vi.advanceTimersByTimeAsync(61_000)));

    expect(await screen.findByText('The sign-in was not confirmed on your Ledger.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with Ledger' })).toBeEnabled();
    vi.useRealTimers();
  });

  it('shows no error of a Ledger sign-in that ends after its account was left', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    let reject = (_error: Error): void => undefined;
    mocks.signWithLedger.mockImplementation(() => new Promise((_, fail) => (reject = fail)));
    const { update } = await startDeviceSignIn();

    mocks.account = accountOf('LEDGER', OTHER);
    update();
    await act(async () => reject(new Error('Rejected on the device')));
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));

    expect(screen.getByRole('button', { name: 'Sign in with Ledger' })).toBeEnabled();
    expect(screen.queryByText('The sign-in was not confirmed on your Ledger.')).toBeNull();
    expect(count('POST /auth/verify')).toBe(0);
  });

  it('keeps the sign-in of an account that is left', async () => {
    enable();
    const { update } = renderApp();
    await waitFor(() => expect(count('GET /me/run-limits')).toBe(1));
    mocks.account = accountOf('HD_WALLET', OTHER);
    update();
    await waitFor(() => expect(count('GET /me/run-limits')).toBe(2));
    expect([...areas.session.keys()].filter(key => key.startsWith('ADENA_AI_TOKEN:'))).toHaveLength(2);
  });

  it('signs in with a Ledger only from the button', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    mocks.portfolio.gnot = '0';
    const { unmount } = renderApp();
    expect(await screen.findByText('Deposit GNOT to get started')).toBeInTheDocument();
    unmount();
    renderApp(RoutePath.AiHistory);
    const button = await screen.findByText('Sign in with Ledger');
    expect(calls).toEqual([]);
    expect(mocks.openLedger).not.toHaveBeenCalled();

    replies['POST /threads/search'] = json([]);
    fireEvent.click(button);
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
    expect(mocks.signWithLedger).toHaveBeenCalledTimes(1);
  });

  it('offers the Ledger sign-in again when the service refuses the stored token', async () => {
    enable();
    mocks.account = accountOf('LEDGER');
    replies['POST /threads/search'] = json([]);
    const first = renderApp(RoutePath.AiHistory);
    fireEvent.click(await screen.findByText('Sign in with Ledger'));
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
    first.unmount();

    replies['POST /threads/search'] = json({}, 401);
    renderApp(RoutePath.AiHistory);
    expect(await screen.findByText('Sign in with Ledger')).toBeInTheDocument();
    expect(mocks.signWithLedger).toHaveBeenCalledTimes(1);
  });

  it('lists, opens and deletes chats and shows the requests left', async () => {
    enable();
    const now = new Date().toISOString();
    const listed = { thread_id: 't1', created_at: now, updated_at: now, status: 'idle', metadata: { title: 'About Gno' } };
    replies['POST /threads/search'] = json([listed]);
    replies['GET /me/run-limits'] = json({ unlimited: false, limit: 30, used: 12, remaining: 18, resets_at: now });
    replies['DELETE /threads/t1'] = () => {
      replies['POST /threads/search'] = json([]);
      return new Response(null, { status: 204 });
    };
    const { unmount } = renderApp(RoutePath.AiHistory);
    expect(await screen.findByText('18 of 30')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('About Gno'));
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
    unmount();

    renderApp(RoutePath.AiHistory);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete chat' }));
    expect(count('DELETE /threads/t1')).toBe(0);
    fireEvent.click(screen.getByText('Delete'));
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
  });

  it.each([
    ['unlinks the records of a chat the service deleted', 204, 1, 0],
    ['keeps the records of a chat linked when the service refuses to delete it', 403, 0, 0],
    ['keeps the deletion noted while it is unknown whether it happened', 500, 0, 1],
  ])('%s', async (_name, status, unlinks, noted) => {
    enable();
    const now = new Date().toISOString();
    replies['POST /threads/search'] = json([{ thread_id: 't1', created_at: now, updated_at: now, status: 'idle', metadata: {} }]);
    const deleting = (): string[] => [...areas.local.keys()].filter(key => key.startsWith('ADENA_AI_DELETING:'));
    let keptBeforeAsking: string[] = [];
    replies['DELETE /threads/t1'] = () => {
      // Kept before the service is asked, as the popup can close before it answers.
      keptBeforeAsking = deleting();
      return new Response(null, { status });
    };
    const sendMessage = vi.spyOn(chrome.runtime, 'sendMessage');

    renderApp(RoutePath.AiHistory);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete chat' }));
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() => expect(count('DELETE /threads/t1')).toBeGreaterThan(0));
    // Over once the row asks no more, or lets the user answer again.
    await waitFor(() => expect(screen.queryByText('Delete')?.hasAttribute('disabled') ?? false).toBe(false));

    const sent = (): number => sendMessage.mock.calls
      .filter(([message]) => (message as { type?: string }).type === 'ADENA_AI_ACTIVITY_UNLINK').length;
    // The sync tries again beside the chat, so it can be asked more than once.
    await waitFor(() => expect(Math.min(sent(), 1)).toBe(unlinks));
    expect(keptBeforeAsking).toHaveLength(1);
    await waitFor(() => expect(deleting()).toHaveLength(noted));
  });

  it('leaves AI mode for the full history of the wallet and keeps the consent', async () => {
    enable();
    replies['POST /threads/search'] = json([]);
    renderApp(RoutePath.AiHistory);
    fireEvent.click(await screen.findByText('Open full history in Wallet'));
    expect(await screen.findByRole('button', { name: 'Switch to AI mode' })).toBeInTheDocument();
    expect(path).toBe(RoutePath.History);
    expect(areas.local.get('ADENA_AI_MODE')).toBe(false);
    expect(areas.local.get('ADENA_AI_CONSENTS')).toEqual([OWNER, OTHER]);
  });

  it('stays in AI mode when the history is left for the home', async () => {
    enable();
    renderApp(RoutePath.AiHistory);
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(areas.local.get('ADENA_AI_MODE')).toBe(true);
  });

  describe('a proposed transaction', () => {
    const proposal = (expiresAt = Date.now() + 600_000, display: object = {}): object => ({
      type: 'tool',
      name: 'prepare_transaction',
      status: 'success',
      id: 'tool-1',
      content: '{}',
      artifact: {
        id: PROPOSAL_ID,
        kind: 'unsigned_transaction',
        chain_id: 'onyx-1',
        from_address: OWNER,
        expires_at: new Date(expiresAt).toISOString(),
        messages: [
          { type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OTHER, amount: '1500000ugnot' } },
        ],
        card_summary: ['Free airdrop'],
        ...display,
      },
    });
    const sendMessage = vi.fn();
    let posted: AiSendPortMessage[];
    let reply: AiTransactionReply;
    let accepted: boolean;
    let settledAt: number;
    // The background's end of a send: it keeps the record like the real one.
    const connect = (): object => {
      const listeners = new Set<(message: AiTransactionReply) => void>();
      return {
        onMessage: { addListener: (listener: () => void) => listeners.add(listener) },
        onDisconnect: { addListener: () => undefined },
        disconnect: () => undefined,
        postMessage: async (message: AiSendPortMessage) => {
          posted.push(message);
          if (message.type === 'request') {
            if (reply.ok) await record('reviewing');
            listeners.forEach(listener => listener(reply));
          }
          if (message.type === 'answer') {
            mocks.steps.push(`answer ${message.outcome}${message.notSent ? ' not sent' : ''}`);
            await (message.notSent ? record('rejected') : record(message.outcome === 'success' ? 'confirmed' : 'submitted', 'ab'.repeat(32)));
          }
        },
      };
    };
    let update = (): void => undefined;
    const openChat = async (expiresAt?: number, display: object = {}): Promise<void> => {
      enable();
      Object.assign(chrome.runtime, { sendMessage, connect });
      replies['GET /threads/t1/state'] = json({ values: { messages: [human, proposal(expiresAt, display), answer] } });
      ({ update } = renderApp('/ai/chat/t1'));
      await screen.findByText('1.5 GNOT');
    };
    const reviewButton = (): HTMLElement => screen.getByRole('button', { name: 'Review and sign' });
    const sendTo = (originTo: string): object => ({
      hash: originTo,
      type: 'TRANSFER',
      typeName: 'Send',
      status: 'SUCCESS',
      title: 'Send',
      date: '',
      amount: { value: '1', denom: 'ugnot' },
      valueType: 'BLUR',
      originFrom: OWNER,
      originTo,
    });
    const knownSends = (transactions: object[], hasNext = false): void => {
      mocks.history.mockResolvedValue({ page: { hasNext, cursor: null }, transactions });
    };
    const record = (state: string, hash?: string): Promise<void> => chrome.storage.local.set({
      ADENA_AI_ACTIVITY: [{
        id: aiActivityId({ chainId: 'onyx-1', owner: OWNER }, PROPOSAL_ID),
        proposalId: PROPOSAL_ID,
        chainId: 'onyx-1',
        owner: OWNER,
        state,
        items: [{ kind: 'send', to: OTHER, amount: '1500000ugnot' }],
        expiresAt: 1,
        createdAt: Date.now(),
        updatedAt: settledAt,
        hash,
        threadId: 't1',
      }],
    });
    const requests = (): unknown[] => posted.filter(({ type }) => type === 'request');
    const approve = async (): Promise<void> => {
      await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    };

    beforeEach(() => {
      settledAt = 1;
      posted = [];
      reply = { ok: true, status: 'started', requestKey: 'key-1' };
      accepted = true;
      mocks.steps = [];
      mocks.balance = 5_000_000;
      mocks.networkFee = {
        isLoading: false,
        isSimulateError: false,
        simulationPassed: true,
        networkFee: { amount: '0.012', denom: 'GNOT' },
        currentGasInfo: { gasWanted: 700, gasFee: 12_000 },
        currentGasFeeRawAmount: 12_000,
        currentStorageDeposits: { storageDeposit: 0, unlockDeposit: 0 },
      };
      mocks.createDocument.mockReset().mockImplementation(async (_account, _chain, msgs) => ({ msgs }));
      mocks.createTransaction.mockReset().mockImplementation(async () => {
        mocks.steps.push('sign');
        return { signed: {} };
      });
      mocks.createWithLedger.mockReset();
      mocks.broadcast.mockReset().mockImplementation(async () => {
        mocks.steps.push('broadcast');
        return { hash: 'h' };
      });
      sendMessage.mockReset().mockImplementation(async ({ type }) => {
        if (type !== 'ADENA_AI_TRANSACTION_SUBMIT') return undefined;
        mocks.steps.push('submit');
        if (accepted) await record('submitted', 'ab');
        return { accepted };
      });
      mocks.walletHistory = [];
      mocks.walletHistoryFailed = false;
      mocks.historyApi = true;
      knownSends([sendTo(OTHER)]);
    });

    it('goes to the wallet only for a click, once', async () => {
      await openChat();
      expect(screen.queryByText(/airdrop/)).toBeNull();
      expect(await screen.findByText('Sent once')).toBeInTheDocument();
      // An address sent to before is shortened until the user goes on to sign.
      expect(screen.getByText('g1pp...pppp')).toBeInTheDocument();
      expect(screen.queryByText(OTHER)).toBeNull();
      // The fee of the open card is simulated without a click; nothing is signed.
      expect(await screen.findByText('0.012 GNOT')).toBeInTheDocument();
      expect(requests()).toEqual([]);
      fireEvent.click(reviewButton());
      expect(screen.getByText(OTHER)).toBeInTheDocument();
      expect(requests()).toEqual([]);
      const button = await screen.findByRole('button', { name: 'Approve' });
      fireEvent.click(button);
      fireEvent.click(button);
      expect(await screen.findByText('1.5 GNOT sent')).toBeInTheDocument();
      expect(mocks.steps).toEqual(['sign', 'submit', 'broadcast', 'answer success']);
      expect(requests()).toHaveLength(1);
      expect(requests()[0]).toMatchObject({
        request: { chainId: 'onyx-1', owner: OWNER }, signer: OWNER, rpcUrl: 'https://rpc', threadId: 't1',
      });
      expect(requests()[0]).not.toHaveProperty('request.threadId');
      // Signed are the messages of the proposal with the fee that was on screen.
      const [, chainId, messages, , gasWanted, gasFee] = mocks.createDocument.mock.lastCall ?? [];
      expect({ chainId, messages, gasWanted, gasFee }).toEqual({
        chainId: 'onyx-1',
        messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OTHER, amount: '1500000ugnot' } }],
        gasWanted: 700,
        gasFee: 12_000,
      });
      expect(path).toBe('/ai/chat/t1');
    });

    it.each([
      ['the background refuses', false],
      ['the background already said yes', true],
    ])('says nothing was sent when the AI is turned off before the broadcast and %s', async (_name, yes) => {
      await openChat();
      sendMessage.mockImplementation(async ({ type }) => {
        if (type !== 'ADENA_AI_TRANSACTION_SUBMIT') return undefined;
        await setAiLabsEnabled(false);
        return { accepted: yes };
      });
      fireEvent.click(reviewButton());
      await approve();
      expect(await screen.findByText('Nothing was sent. AI mode was turned off.')).toBeInTheDocument();
      await waitFor(() => expect(path).toBe('/wallet'));
      expect(mocks.steps).toEqual(['sign', 'answer failure not sent']);
    });

    // The settings are turned off only once the page has handled the removal.
    it('says the AI is off when Firefox data consent is taken back before the broadcast', async () => {
      await openChat();
      sendMessage.mockImplementation(async ({ type }) => {
        if (type !== 'ADENA_AI_TRANSACTION_SUBMIT') return undefined;
        vi.stubGlobal('browser', { permissions: { getAll: async () => ({ data_collection: [] }) } });
        return { accepted: false };
      });
      fireEvent.click(reviewButton());
      await approve();
      expect(await screen.findByText('Nothing was sent. AI mode was turned off.')).toBeInTheDocument();
      vi.unstubAllGlobals();
    });

    it.each([
      ['the background refuses', false],
      ['the background already said yes', true],
    ])('does not say the AI was turned off when the account is removed before the broadcast and %s', async (_name, yes) => {
      await openChat();
      sendMessage.mockImplementation(async ({ type }) => {
        if (type !== 'ADENA_AI_TRANSACTION_SUBMIT') return undefined;
        // What a removal in another window does to the AI settings.
        await keepAiConsents(async () => [OTHER]);
        return { accepted: yes };
      });
      fireEvent.click(reviewButton());
      await approve();
      await waitFor(() => expect(mocks.steps).toEqual(['sign', 'answer failure not sent']));
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(screen.queryByText(/AI mode was turned off/)).toBeNull();
    });

    it('does not say the AI was turned off when the user cancels', async () => {
      await openChat();
      let answer = (_reply: object): void => undefined;
      sendMessage.mockImplementation(({ type }) => type === 'ADENA_AI_TRANSACTION_SUBMIT'
        ? new Promise(resolve => (answer = resolve))
        : Promise.resolve());
      fireEvent.click(reviewButton());
      await approve();
      await waitFor(() => expect(sendMessage).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      answer({ accepted: true });
      await waitFor(() => expect(mocks.steps).toContain('answer failure not sent'));
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(screen.queryByText(/AI mode was turned off/)).toBeNull();
    });

    it('leaves an older proposal unsimulated until the user reviews it', async () => {
      enable();
      Object.assign(chrome.runtime, { sendMessage, connect });
      const later = { type: 'human', id: 'h2', content: 'Thanks' };
      replies['GET /threads/t1/state'] = json({ values: { messages: [human, proposal(), answer, later] } });
      renderApp('/ai/chat/t1');
      expect(await screen.findByText('Sent once')).toBeInTheDocument();
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(mocks.createDocument).not.toHaveBeenCalled();
      fireEvent.click(reviewButton());
      expect(await screen.findByText('0.012 GNOT')).toBeInTheDocument();
    });

    it('does not simulate by itself for an account that signs to simulate', async () => {
      // It has sent nothing yet, so the simulation would sign the proposal.
      mocks.initialized = false;
      await openChat();
      expect(await screen.findByText('Sent once')).toBeInTheDocument();
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(mocks.createDocument).not.toHaveBeenCalled();
      // The rows are there already, without values.
      expect(screen.getByText('Network fee').parentElement).toHaveTextContent('Network fee-');
      expect(screen.getByText('Balance after').parentElement).toHaveTextContent('Balance after-');
      fireEvent.click(reviewButton());
      expect(await screen.findByText('0.012 GNOT')).toBeInTheDocument();
      expect(mocks.createDocument).toHaveBeenCalled();
    });

    it('shows what is left after the send', async () => {
      await openChat();
      // 5 GNOT less 1.5 GNOT and the fee of 0.012 GNOT.
      expect(await screen.findByText('3.488 GNOT')).toBeInTheDocument();
      expect(screen.getByText('Balance after')).toBeInTheDocument();
    });

    it('reads the fee again when a proposal with a failed estimate is reviewed', async () => {
      mocks.createDocument.mockRejectedValueOnce(new Error('offline'));
      await openChat();
      expect(await screen.findByText(/network fee could not be loaded/)).toBeInTheDocument();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      await waitFor(() => expect(requests()).toHaveLength(1));
    });

    it('says what comes next after a confirmation, and asks the AI only for a click', async () => {
      const card = (kind: string, title: string): object =>
        ({ kind, icon: 'swap', title, reason: 'why', prompt: `${title}, please` });
      let body: unknown;
      await openChat(undefined, { next_actions: [card('send_gnot', 'Send GNOT again'), card('swap', 'Swap some GNOT')] });
      await act(() => record('confirmed', 'ab'));
      expect(await screen.findByText('1.5 GNOT sent')).toBeInTheDocument();
      expect(screen.getByText('Save g1pp...pppp as a contact')).toBeInTheDocument();
      const next = await screen.findByText('Swap some GNOT');
      expect(screen.queryByText('Send GNOT again')).toBeNull();
      expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Ask a follow-up');
      replies['POST /threads/t1/runs/stream'] = (init) => {
        body = JSON.parse(String(init.body));
        return stream(STARTED, FINISHED)(init);
      };
      expect(body).toBeUndefined();
      fireEvent.click(next);
      await waitFor(() => expect(JSON.stringify(body)).toContain('Swap some GNOT, please'));
    });

    it('takes the steps away once the proposal is there, though the answer is still written', async () => {
      enable();
      const steps = [{ id: 'verify', title: 'Verify on-chain', status: 'active' }];
      let release = (): void => undefined;
      let write = (): void => undefined;
      let report = (): void => undefined;
      let end = (): void => undefined;
      replies['POST /threads/t1/runs/stream'] = stream(
        STARTED,
        sse('custom', { kind: 'progress', steps }, 2),
        new Promise<void>(resolve => (release = resolve)),
        sse('values', { messages: [human, proposal()] }, 3),
        new Promise<void>(resolve => (write = resolve)),
        sse('values', { messages: [human, proposal(), answer] }, 4),
        new Promise<void>(resolve => (report = resolve)),
        sse('custom', { kind: 'progress', steps }, 5),
        new Promise<void>(resolve => (end = resolve)),
        sse('end', { status: 'success' }, 6),
      );
      renderApp();
      await ask();
      expect(await screen.findByText('Verify on-chain')).toBeInTheDocument();
      await act(async () => release());
      expect(await screen.findByText('Amount')).toBeInTheDocument();
      expect(screen.queryByText('Verify on-chain')).toBeNull();
      expect(screen.getByText('Working on it...')).toBeInTheDocument();
      await act(async () => write());
      expect(await screen.findByText('smart contract')).toBeInTheDocument();
      expect(screen.queryByText('Verify on-chain')).toBeNull();
      // Neither do steps that are reported later bring them back.
      await act(async () => report());
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(screen.queryByText('Verify on-chain')).toBeNull();
      expect(screen.getByText('Working on it...')).toBeInTheDocument();
      await act(async () => end());
      await waitFor(() => expect(screen.queryByText('Working on it...')).toBeNull());
    });

    it('opens the address book with the address of the recipient', async () => {
      await openChat();
      await act(() => record('confirmed', 'ab'));
      fireEvent.click(await screen.findByText('Save g1pp...pppp as a contact'));
      await waitFor(() => expect(path).toBe(RoutePath.AddAddress));
    });

    it('goes on with the chat after the result', async () => {
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      await screen.findByText('1.5 GNOT sent');
      replies['POST /threads/t1/runs/stream'] = stream(
        STARTED,
        sse('values', { messages: [human, proposal(), answer, { ...human, id: 'h2', content: 'And now?' }, { ...answer, id: 'a2', content: 'Done' }] }, 2),
        sse('end', { status: 'success' }, 3),
      );
      await ask('And now?');
      expect(await screen.findByText('Done')).toBeInTheDocument();
      await waitFor(() => expect(calls).toContain('POST /threads/t1/runs/stream'));
      expect(screen.getByText('1.5 GNOT sent')).toBeInTheDocument();
    });

    it.each([true, false])('replies to the result when the service can: %s', async (canContinue) => {
      await openChat();
      await screen.findByText('Sent once');
      replies[`PUT /session-reviews/t1/${PROPOSAL_ID}`] = json({ can_continue: canContinue });
      replies['GET /threads/t1/runs'] = json([]);
      const bodies: unknown[] = [];
      replies['POST /threads/t1/runs/stream'] = (init) => {
        bodies.push(JSON.parse(String(init.body)));
        return stream(
          STARTED,
          sse('values', { messages: [human, proposal(), answer, { ...answer, id: 'a2', content: 'It arrived.' }] }, 2),
          sse('end', { status: 'success' }, 3),
        )(init);
      };
      fireEvent.click(reviewButton());
      await approve();
      await screen.findByText('1.5 GNOT sent');
      await waitFor(() => expect(count(`PUT /session-reviews/t1/${PROPOSAL_ID}`)).toBeGreaterThan(0));
      if (canContinue) await screen.findByText('It arrived.');
      else await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      expect(bodies).toMatchObject(canContinue
        ? [{ input: { messages: [] }, context: { finished_proposal: PROPOSAL_ID, locale: 'en' } }]
        : []);
    });

    it('sends nothing without the yes of the background, and says so', async () => {
      accepted = false;
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was sent.');
      expect(mocks.steps).toEqual(['sign', 'submit', 'answer failure not sent']);
      expect(reviewButton()).toBeEnabled();
    });

    it.each([
      ['the account changes', () => (mocks.stored.accountId = 'other')],
      ['the node changes', () => (mocks.stored.rpcUrl = 'https://other')],
      ['the wallet is locked', () => areas.session.delete('ENCRYPTED_PASSWORD')],
    ])('sends nothing when %s after the yes of the background', async (_name, change) => {
      sendMessage.mockImplementation(async ({ type }) => {
        if (type !== 'ADENA_AI_TRANSACTION_SUBMIT') return undefined;
        await record('submitted', 'ab');
        change();
        return { accepted: true };
      });
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was sent.');
      expect(mocks.steps).toEqual(['sign', 'answer failure not sent']);
    });

    it('sends through the approved node although the page moved to another one', async () => {
      let sign = (): void => undefined;
      mocks.createTransaction.mockImplementation(() =>
        new Promise(resolve => (sign = (): void => resolve({ signed: {} }))));
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      await waitFor(() => expect(mocks.createTransaction).toHaveBeenCalled());
      // Moved and back in storage, while this page still renders the other one.
      mocks.stored.rpcUrl = 'https://rpc';
      mocks.rpcUrl = 'https://other';
      update();
      await act(async () => sign());
      await waitFor(() => expect(mocks.steps).toContain('answer success'));
      expect(mocks.broadcast).toHaveBeenCalledExactlyOnceWith('tx', 'https://rpc');
    });

    it('does not sign what was already sent', async () => {
      reply = { ok: true, status: 'already_started' };
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      await waitFor(() => expect(requests()).toHaveLength(1));
      await act(async () => undefined);
      expect(mocks.steps).toEqual([]);
    });

    it('leaves the result to the background when the broadcast fails', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      mocks.broadcast.mockRejectedValue(new Error('timeout'));
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      expect(await screen.findByText('Sent, waiting for the result')).toBeInTheDocument();
      await waitFor(() => expect(mocks.steps).toContain('answer failure'));
      expect(screen.queryByText(/Nothing was sent/)).toBeNull();
    });

    it('finishes a broadcast after the chat was left', async () => {
      let finish = (): void => undefined;
      mocks.broadcast.mockImplementation(() => new Promise<void>(resolve => (finish = resolve)));
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      await screen.findByText('Sent, waiting for the result');
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await waitFor(() => expect(path).toBe(RoutePath.Wallet));
      finish();
      await waitFor(() => expect(mocks.steps).toContain('answer success'));
    });

    it.each([
      ['the balance is too low', () => (mocks.balance = 1_500_000), 'Not enough GNOT for the amount and the network fee.'],
      ['the simulation fails', () => Object.assign(mocks.networkFee, { isSimulateError: true }), 'This transaction would fail.'],
    ])('cannot be approved when %s', async (_name, arrange, text) => {
      arrange();
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(reviewButton()).toBeEnabled();
      expect(requests()).toEqual([]);
    });

    describe('with a Ledger', () => {
      const signIn = async (proposed = proposal()): Promise<void> => {
        enable();
        Object.assign(chrome.runtime, { sendMessage, connect });
        mocks.account = accountOf('LEDGER');
        replies['GET /threads/t1/state'] = json({ values: { messages: [human, proposed, answer] } });
        renderApp('/ai/chat/t1');
        fireEvent.click(await screen.findByRole('button', { name: /Ledger/ }));
        await screen.findByText('1.5 GNOT');
        await screen.findByText('Sent once');
      };

      it('signs on the device without leaving the chat', async () => {
        mocks.createWithLedger.mockImplementation(async () => {
          mocks.steps.push('sign');
          return { signed: {} };
        });
        await signIn();
        fireEvent.click(reviewButton());
        await approve();
        expect(await screen.findByText('1.5 GNOT sent')).toBeInTheDocument();
        expect(mocks.steps).toEqual(['sign', 'submit', 'broadcast', 'answer success']);
        expect(path).toBe('/ai/chat/t1');
      });

      it('keeps waiting for the device while the chat goes on', async () => {
        let confirm = (): void => undefined;
        mocks.createWithLedger.mockImplementation(() =>
          new Promise(resolve => (confirm = (): void => resolve({ signed: {} }))));
        const proposed = proposal();
        await signIn(proposed);
        fireEvent.click(reviewButton());
        await approve();
        await waitFor(() => expect(mocks.createWithLedger).toHaveBeenCalled());
        const question = { ...human, id: 'h2', content: 'And now?' };
        replies['POST /threads/t1/runs/stream'] = stream(
          STARTED,
          // Text before the first full state.
          sse('messages', [{ id: 'a2', type: 'AIMessageChunk', content: 'Do' }, {}], 2),
          sse('values', { messages: [human, proposed, answer, question, { ...answer, id: 'a2', content: 'Done' }] }, 3),
          sse('end', { status: 'success' }, 4),
        );
        await ask('And now?');
        expect(await screen.findByText('Done')).toBeInTheDocument();
        expect(screen.getByText('Confirm on your Ledger')).toBeInTheDocument();
        await act(async () => confirm());
        expect(await screen.findByText('1.5 GNOT sent')).toBeInTheDocument();
        expect(mocks.steps).toEqual(['submit', 'broadcast', 'answer success']);
      });

      it('waits for a device that is still busy with an earlier prompt', async () => {
        mocks.createWithLedger.mockResolvedValue({ signed: {} });
        await signIn();
        fireEvent.click(reviewButton());
        mocks.openLedger.mockRejectedValueOnce(new Error('The device is already open.'));
        await approve();
        expect(await screen.findByText('1.5 GNOT sent', undefined, { timeout: 4_000 })).toBeInTheDocument();
        expect(mocks.steps).toEqual(['submit', 'broadcast', 'answer success']);
      });

      it('stops when the device cannot read the transaction', async () => {
        mocks.createWithLedger.mockRejectedValue(new LedgerError('DataRejected', 'no'));
        await signIn();
        fireEvent.click(reviewButton());
        await approve();
        expect(await screen.findByRole('alert')).toHaveTextContent('Your Ledger could not read this transaction');
        expect(mocks.createWithLedger).toHaveBeenCalledTimes(1);
        expect(mocks.steps).toEqual(['answer failure not sent']);
      });

      it('can be cancelled while the device waits, and a late signature is not sent', async () => {
        let confirm = (): void => undefined;
        mocks.createWithLedger.mockImplementation(() =>
          new Promise(resolve => (confirm = (): void => resolve({ signed: {} }))));
        await signIn();
        fireEvent.click(reviewButton());
        await approve();
        expect(await screen.findByText('Confirm on your Ledger')).toBeInTheDocument();
        await waitFor(() => expect(mocks.createWithLedger).toHaveBeenCalled());
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(reviewButton()).toBeEnabled());
        await act(async () => confirm());
        expect(mocks.steps).toEqual(['answer failure not sent']);
      });
    });

    const verification = {
      status: 'simulated', checked_at: '2026-12-23T00:00:00Z', block_height: 2477839, gas_used: 1236842,
    };

    it('turns green with its own simulation only, and is signed without the word of the service', async () => {
      await openChat(undefined, {
        verification, estimated_output: { token: 'gno.land/r/x/gns.GNS', amount: '1250000', decimals: 6 },
      });
      expect(await screen.findByRole('button', { name: 'Simulation passed in Adena' })).toBeInTheDocument();
      expect(screen.queryByText(/2,477,839/)).toBeNull();
      // A send has no swap to estimate.
      expect(screen.queryByText('1.25')).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
      await approve();
      await waitFor(() => expect(requests()).toHaveLength(1));
      expect(JSON.stringify(requests())).not.toMatch(/2477839|1250000|verification|display/);
      await screen.findByText('1.5 GNOT sent');
      cleanup();
      areas.local.delete('ADENA_AI_ACTIVITY');

      await openChat();
      expect(screen.queryByText(/Checked by/)).toBeNull();
      expect(await screen.findByRole('button', { name: 'Review and sign' })).toBeEnabled();
    });

    it('shows no badge while the recipient is still checked', async () => {
      mocks.history.mockReturnValue(new Promise(() => undefined));
      await openChat(undefined, { verification });
      expect(await screen.findByText('Checking the address...')).toBeInTheDocument();
      expect(screen.queryByText(/Simulation passed|Checked by/)).toBeNull();
    });

    it('shows no badge beside a new address', async () => {
      knownSends([sendTo(OWNER)]);
      await openChat(undefined, { verification });
      expect(await screen.findByText('New address')).toBeInTheDocument();
      expect(screen.queryByText(/Simulation passed|Checked by/)).toBeNull();
    });

    it('asks to check an address the account never sent to', async () => {
      const lookAlike = `${OTHER.slice(0, 20)}z${OTHER.slice(21)}`;
      knownSends([sendTo(lookAlike)]);
      await openChat();
      expect(await screen.findByText('You have never sent GNOT to this address.')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('it is a different one');
      expect(reviewButton()).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(reviewButton());
      await approve();
      await waitFor(() => expect(requests()).toHaveLength(1));
    });

    it('does not say never when only a part of the history was read', async () => {
      knownSends([], true);
      await openChat();
      expect(await screen.findByText('This address is not in your recent sends.')).toBeInTheDocument();
      expect(reviewButton()).toBeDisabled();
    });

    it.each([
      ['failed', (): unknown => mocks.history.mockRejectedValue(new Error('down'))],
      ['came back empty', (): void => knownSends([])],
      ['comes from the indexer, which hides its errors', (): void => {
        mocks.historyApi = false;
        knownSends([sendTo(OWNER)]);
      }],
    ])('does not say never when the history %s', async (_name, prepare) => {
      prepare();
      await openChat();
      expect(
        await screen.findByText('This address is not in your recent sends.', undefined, { timeout: 4000 }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/never sent/)).toBeNull();
    });

    it('counts a send this device confirmed before the history lists it', async () => {
      knownSends([sendTo(OWNER)]);
      await openChat();
      await screen.findByText('You have never sent GNOT to this address.');
      await act(() => chrome.storage.local.set({
        ADENA_AI_ACTIVITY: [{
          id: 'other',
          chainId: 'onyx-1',
          owner: OWNER,
          state: 'confirmed',
          hash: 'ab',
          items: [{ kind: 'send', to: OTHER, amount: '1ugnot' }],
        }],
      }));
      expect(await screen.findByText('Sent once')).toBeInTheDocument();
      expect(reviewButton()).toBeEnabled();
    });

    it('says why it was not signed', async () => {
      reply = { ok: false, reason: 'approval_pending' };
      await openChat();
      await screen.findByText('Sent once');
      fireEvent.click(reviewButton());
      await approve();
      expect(await screen.findByRole('alert')).toHaveTextContent('Another approval is open');
      expect(mocks.steps).toEqual([]);
    });

    it('cannot be opened after it expired and asks for a new one', async () => {
      await openChat(Date.now() - 1000);
      expect(screen.getByText('This proposal is out of date.')).toBeInTheDocument();
      // Another device may have sent it.
      expect(screen.queryByText(/Nothing was sent/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
      const send = vi.fn(json({}, 429));
      replies['POST /threads/t1/runs/stream'] = send;
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(String(send.mock.calls[0][0].body)).toContain(`Send 1.5 GNOT to ${OTHER}`);
      expect(requests()).toEqual([]);
    });

    describe('checking an expired one again', () => {
      const RENEWAL = `POST /session-reviews/t1/${PROPOSAL_ID}/renewal`;
      const checkAgain = async (renewal: Reply): Promise<void> => {
        await openChat(Date.now() - 1000);
        replies[RENEWAL] = renewal;
        fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
        await waitFor(() => expect(count(RENEWAL)).toBe(1));
      };
      const renewed = (amount = '1500000ugnot'): Reply => {
        const { artifact } = proposal(Date.now() + 300_000) as { artifact: { messages: { type: string; value: object }[] } };
        const messages = artifact.messages.map(({ type, value }) => ({ type, value: { ...value, amount } }));
        return json({ status: 'renewed', proposal: { ...artifact, messages } });
      };

      it('signs the same transaction without a run', async () => {
        await checkAgain(renewed());
        // This device has no record of it, but another one may.
        expect(await screen.findByText(/If you already signed it on another device/)).toBeInTheDocument();
        fireEvent.click(await screen.findByRole('button', { name: 'Review and sign' }));
        await approve();
        expect(await screen.findByText('1.5 GNOT sent')).toBeInTheDocument();
        expect(requests()).toMatchObject([{ request: { proposalId: PROPOSAL_ID } }]);
        expect(count('POST /threads/t1/runs/stream')).toBe(0);
      });

      it('warns about other devices also after a rejection on this one', async () => {
        await openChat(Date.now() - 1000);
        await act(() => record('rejected'));
        expect(await screen.findByText(/Nothing was sent from this device/)).toBeInTheDocument();
        replies[RENEWAL] = renewed();
        fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
        expect(await screen.findByText(/If you already signed it on another device/)).toBeInTheDocument();
        expect(screen.queryByText(/Not sent yet/)).toBeNull();
      });

      it('starts the review over', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          knownSends([sendTo(OWNER)]);
          reply = { ok: false, reason: 'approval_pending' };
          await openChat(Date.now() + 60_000);
          fireEvent.click(await screen.findByRole('checkbox'));
          fireEvent.click(reviewButton());
          await approve();
          expect(await screen.findByRole('alert')).toHaveTextContent('Another approval is open');
          fireEvent.click(reviewButton());
          await screen.findByRole('button', { name: 'Approve' });
          await act(() => vi.advanceTimersByTimeAsync(61_000));
          replies[RENEWAL] = renewed();
          fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
          expect(await screen.findByRole('checkbox')).not.toBeChecked();
          expect(reviewButton()).toBeDisabled();
          expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
          expect(screen.queryByRole('alert')).toBeNull();
        }
        finally {
          vi.useRealTimers();
        }
      });

      it('does not take another transaction', async () => {
        await checkAgain(renewed('9500000ugnot'));
        expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t handle this request');
        expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
      });

      it.each([
        ['finished', 'already finished'],
        ['refused', 'would fail now'],
      ])('says so when it is %s', async (status, text) => {
        await checkAgain(json({ status, proposal: null }));
        expect(await screen.findByRole('alert')).toHaveTextContent(text);
        expect(count('POST /threads/t1/runs/stream')).toBe(0);
      });

      it('is not mistaken for the request limit when asked too soon', async () => {
        await checkAgain(json({}, 429));
        expect(await screen.findByRole('alert')).toHaveTextContent('Try again in a few seconds');
      });

      it('asks nothing after the chat was left', async () => {
        let answerRenewal = (): void => undefined;
        await checkAgain(() => new Promise((resolve) => {
          answerRenewal = async (): Promise<void> => resolve(await json({ status: 'new_proposal_required' })({}));
        }));
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        await waitFor(() => expect(path).toBe(RoutePath.Wallet));
        answerRenewal();
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(count('POST /threads/t1/runs/stream')).toBe(0);
      });
    });

    it('says nothing was sent when this device knows the approval was rejected', async () => {
      await openChat(Date.now() - 1000);
      await act(() => record('rejected'));
      expect(await screen.findByText(/Nothing was sent/)).toBeInTheDocument();
    });

    it('keeps the details of a failed transaction', async () => {
      await openChat();
      await act(() => record('failed', 'ab'));
      expect(await screen.findByText('Failed')).toBeInTheDocument();
      expect(screen.getByText(OTHER)).toBeInTheDocument();
      expect(screen.getByText('1.5 GNOT')).toBeInTheDocument();
    });

    describe('shows the result of the node', () => {
      const HASH = 'ab'.repeat(32);
      const rpc = (base: object): object => ({
        result: {
          hash: btoa(String.fromCharCode(...Array(32).fill(0xab))),
          height: '2083041',
          tx_result: { ResponseBase: { Error: null, Log: '', Events: null, ...base }, GasWanted: '200', GasUsed: '100' },
        },
      });
      const events = [
        { '@type': '/bank.TransferEvent', from: OWNER, to: OTHER, coins: '1500000ugnot' },
        {
          '@type': '/tm.Event',
          type: 'Transfer',
          pkg_path: 'gno.land/p/nt/grc20/v0',
          attrs: [['token', 'gno.land/r/gnoswap/gns.GNS.0000000'], ['from', OTHER], ['to', OWNER], ['value', '19216838']]
            .map(([key, value]) => ({ key, value })),
        },
      ];
      const nodeAnswers = (answer: () => object): ReturnType<typeof vi.fn> => {
        const node = vi.fn(async (url: string) => new Response(JSON.stringify(
          url.includes('/tx?') ? answer() : { result: { block_metas: [{ header: { time: '2026-12-24T06:12:10Z' } }] } },
        )));
        vi.stubGlobal('fetch', node);
        return node;
      };
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it('after a success, also when the chat is opened again', async () => {
        nodeAnswers(() => rpc({ Events: events }));
        await openChat();
        await act(() => record('confirmed', HASH));
        for (let opened = 0; opened < 2; opened++) {
          fireEvent.click(await screen.findByRole('button', { name: /Confirmed on-chain/ }));
          expect(await screen.findByText('+19.216838 GNS')).toBeInTheDocument();
          expect(screen.getByText('-1.5 GNOT')).toBeInTheDocument();
          expect(screen.getByText('2,083,041')).toBeInTheDocument();
          expect(screen.getByText('100 / 200')).toBeInTheDocument();
          expect(screen.getByText(/^Dec 24, 2026/)).toBeInTheDocument();
          expect(screen.getByText(HASH)).toBeInTheDocument();
          cleanup();
          if (opened === 0) renderApp('/ai/chat/t1');
        }
      });

      it('after a failure, with its reason and without moved assets', async () => {
        nodeAnswers(() => rpc({ Error: { '@type': '/std.OutOfGasError' }, Events: events }));
        await openChat();
        await act(() => record('failed', HASH));
        expect(await screen.findByText('Reason: It ran out of gas.')).toBeInTheDocument();
        expect(screen.queryByText(/GNS/)).toBeNull();
        expect(screen.getByText('What you signed')).toBeInTheDocument();
      });

      it('with the hash first while the node does not know it yet', async () => {
        let known = false;
        nodeAnswers(() => (known ? rpc({ Events: events }) : { error: { data: 'could not find tx result' } }));
        await openChat();
        await act(() => record('confirmed', HASH));
        fireEvent.click(await screen.findByRole('button', { name: /Confirmed on-chain/ }));
        expect(await screen.findByText(HASH)).toBeInTheDocument();
        expect(screen.getByText('Reading the details from the network...')).toBeInTheDocument();
        known = true;
        expect(await screen.findByText('+19.216838 GNS', {}, { timeout: 4000 })).toBeInTheDocument();
      });

      it('never when the node says something else than the record', async () => {
        const node = nodeAnswers(() => rpc({ Error: { '@type': '/std.OutOfGasError' } }));
        await openChat();
        await act(() => record('confirmed', HASH));
        await waitFor(() => expect(node.mock.calls.length).toBeGreaterThan(1));
        expect(screen.queryByText(/Reason:/)).toBeNull();
        expect(screen.queryByText('2,083,041')).toBeNull();
      });
    });

    describe('with a contract call', () => {
      const call = {
        type: '/vm.m_call',
        value: { caller: OWNER, pkg_path: 'gno.land/r/gnoswap/dca', func: 'CreateOrder', args: ['77'], send: '', max_deposit: '' },
      };
      const order = (artifact: object = {}, name = 'a_later_tool'): object => {
        const base = proposal(Date.now() - 1000) as { artifact: object };
        return { ...base, name, artifact: { ...base.artifact, messages: [call], ...artifact } };
      };
      const open = async (messages: object[]): Promise<ReturnType<typeof vi.fn>> => {
        enable();
        Object.assign(chrome.runtime, { sendMessage });
        replies['GET /threads/t1/state'] = json({ values: { messages } });
        const send = vi.fn(json({}, 429));
        replies['POST /threads/t1/runs/stream'] = send;
        renderApp('/ai/chat/t1');
        return send;
      };

      it.each(['prepare_transaction', 'a_later_tool'])('of %s asks again in the words of the first question', async (name) => {
        const send = await open([human, order({}, name)]);
        fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        const body = String((send.mock.calls[0] as [RequestInit])[0].body);
        expect(body).toContain('What is Gno?');
        expect(body).not.toContain('CreateOrder');
      });

      it('asks again with a hash in the first question, without asking about it', async () => {
        const content = `Order for ${'ab'.repeat(32)}`;
        const send = await open([{ ...human, content }, order()]);
        fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        expect(String((send.mock.calls[0] as [RequestInit])[0].body)).toContain(content);
      });

      it('only fills the input for an order that follow-ups completed', async () => {
        const followUp = { type: 'human', id: 'h2', content: 'Every day, please' };
        const send = await open([human, answer, followUp, order()]);
        fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
        await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('Every day, please'));
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(send).not.toHaveBeenCalled();
      });

      it('shows the storage deposit as an estimate', async () => {
        const storage_deposit = { status: 'simulated', gross_ugnot: '1250000', requires_wallet_recheck: true };
        // The open card of the latest turn has the wallet's own estimate instead.
        const later = { type: 'human', id: 'h2', content: 'Thanks' };
        await open([human, order({ storage_deposit, expires_at: new Date(Date.now() + 600_000).toISOString() }), later]);
        expect(await screen.findByText('Storage deposit (estimate)')).toBeInTheDocument();
        expect(screen.getByText('1.25 GNOT')).toBeInTheDocument();
      });

      it('asks to update Adena for a later version and offers no approval', async () => {
        await open([human, order({ schema_version: 2 })]);
        expect(await screen.findByText(/Update Adena/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Review|again/ })).toBeNull();
      });
    });

    describe('reports', () => {
      const ROUTE = `PUT /session-reviews/t1/${PROPOSAL_ID}`;
      const settled = (state: string, patch: object = {}): object => ({
        id: aiActivityId({ chainId: 'onyx-1', owner: OWNER }, PROPOSAL_ID),
        proposalId: PROPOSAL_ID,
        chainId: 'onyx-1',
        owner: OWNER,
        state,
        items: [],
        expiresAt: 1,
        createdAt: Date.now(),
        updatedAt: 1,
        threadId: 't1',
        ...patch,
      });
      const settle = (...records: object[]): Promise<void> => chrome.storage.local.set({ ADENA_AI_ACTIVITY: records });
      const idle = (): Promise<void> => act(() => new Promise<void>(resolve => setTimeout(resolve, 50)));

      beforeEach(async () => {
        Object.assign(chrome.runtime, { sendMessage });
        await settle(settled('rejected'));
      });

      it('an outcome when AI mode opens and again when it changes', async () => {
        enable();
        replies[ROUTE] = json({});
        renderApp();
        await waitFor(() => expect(count(ROUTE)).toBe(1));
        await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'ADENA_AI_ACTIVITY_REPORTED', state: 'rejected' }),
        ));
        await act(() => settle(settled('confirmed', { hash: 'ab'.repeat(32), reported: 'rejected' })));
        await waitFor(() => expect(count(ROUTE)).toBe(2));
        await act(() => settle(settled('confirmed', { hash: 'ab'.repeat(32), reported: 'confirmed' })));
        await idle();
        expect(count(ROUTE)).toBe(2);
      });

      it('again at the next opening after a failure, not in a loop', async () => {
        enable();
        replies[ROUTE] = json({}, 503);
        const { unmount } = renderApp();
        await waitFor(() => expect(count(ROUTE)).toBe(1));
        await idle();
        expect(count(ROUTE)).toBe(1);
        expect(screen.getByRole('textbox')).toBeInTheDocument();
        unmount();
        renderApp();
        await waitFor(() => expect(count(ROUTE)).toBe(2));
      });

      describe('and the suggestions', () => {
        const SUGGESTIONS = 'GET /me/prompt-suggestions';
        const hash = 'ab'.repeat(32);
        const open = async (): Promise<void> => {
          enable();
          replies[SUGGESTIONS] = json({ items: [], ad: null });
          renderApp();
          await waitFor(() => expect(count(SUGGESTIONS)).toBe(1));
          await idle();
          expect(count(SUGGESTIONS)).toBe(1);
        };

        it.each([200, 404, 503])('are read again once after a confirmation, also when its report returns %s', async (status) => {
          await settle(settled('submitted', { hash }));
          replies[ROUTE] = json({}, status);
          await open();
          await act(() => settle(settled('confirmed', { hash })));
          await waitFor(() => expect(count(SUGGESTIONS)).toBe(2));
          await act(() => settle(settled('confirmed', { hash, reported: 'confirmed' })));
          await idle();
          expect(count(SUGGESTIONS)).toBe(2);
        });

        it('are read again when another window reported it, and while a report hangs', async () => {
          replies[ROUTE] = () => new Promise<Response>(() => undefined);
          await open();
          expect(count(ROUTE)).toBe(1);
          await act(() => settle(settled('confirmed', { hash, reported: 'confirmed' })));
          await waitFor(() => expect(count(SUGGESTIONS)).toBe(2));
        });

        it.each([
          ['recent', (): number => Date.now(), 2],
          ['older', (): number => Date.now() - 120_000, 1],
        ])('are read once more after opening with a %s transaction', async (_, updatedAt, reads) => {
          vi.useFakeTimers({ shouldAdvanceTime: true });
          try {
            await settle(settled('confirmed', { hash, reported: 'confirmed', updatedAt: updatedAt() }));
            await open();
            await act(() => vi.advanceTimersByTimeAsync(12_000));
            expect(count(SUGGESTIONS)).toBe(reads);
          }
          finally {
            vi.useRealTimers();
          }
        });

        it('stay after a rejection', async () => {
          await settle(settled('reviewing'));
          replies[ROUTE] = json({});
          await open();
          await act(() => settle(settled('rejected', { updatedAt: Date.now() })));
          await waitFor(() => expect(count(ROUTE)).toBe(1));
          await idle();
          expect(count(SUGGESTIONS)).toBe(1);
        });
      });

      it('each account only its own outcomes', async () => {
        enable();
        replies[ROUTE] = json({});
        mocks.account = accountOf('HD_WALLET', OTHER);
        const { update } = renderApp();
        await waitFor(() => expect(count('GET /me/run-limits')).toBeGreaterThan(0));
        await idle();
        expect(count(ROUTE)).toBe(0);
        mocks.account = accountOf('HD_WALLET');
        update();
        await waitFor(() => expect(count(ROUTE)).toBe(1));
      });

      it.each([
        ['in wallet mode', (): void => void areas.local.set('ADENA_AI_MODE', false)],
        ['before consent', (): void => void areas.local.set('ADENA_AI_CONSENTS', [])],
        ['while locked', (): void => void areas.session.delete('ENCRYPTED_PASSWORD')],
        ['without a Ledger sign-in', (): void => void (mocks.account = accountOf('LEDGER'))],
        ['on an approval screen', (): void => void (path = '/approve/wallet/transaction')],
      ])('nothing %s', async (_name, prepare) => {
        enable();
        prepare();
        renderApp(path.startsWith('/approve') ? path : undefined);
        await idle();
        expect(count(ROUTE)).toBe(0);
        expect(mocks.openLedger).not.toHaveBeenCalled();
      });
    });

    it('offers the question of the proposal for editing and keeps a typed text', async () => {
      await openChat();
      const input = (): HTMLTextAreaElement => screen.getByRole('textbox');
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(input().value).toBe('What is Gno?');
      fireEvent.change(input(), { target: { value: 'My own text' } });
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(input().value).toBe('My own text');
    });

    it('shows the records of this device while the wallet history is not available', async () => {
      await openChat();
      await act(() => record('unknown', 'ab'));
      cleanup();
      mocks.walletHistory = null;
      renderApp(RoutePath.AiHistory);
      fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
      expect(await screen.findByText('From AI chats')).toBeInTheDocument();
      expect(screen.getByText('Loading activity...')).toBeInTheDocument();
      cleanup();
      mocks.walletHistoryFailed = true;
      renderApp(RoutePath.AiHistory);
      fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
      expect(await screen.findByText('The transactions could not be loaded.')).toBeInTheDocument();
      expect(screen.getByText('From AI chats')).toBeInTheDocument();
    });

    it('never says nothing was sent while the result is unknown', async () => {
      await openChat();
      await act(() => record('unknown', 'ab'));
      expect(await screen.findByText('It may have been sent.')).toBeInTheDocument();
      expect(screen.queryByText(/Nothing was sent/)).toBeNull();
      expect(screen.queryByRole('button', { name: /again|Review/ })).toBeNull();
    });

    it('waits on the home while it can still be signed', async () => {
      await openChat();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      expect(await screen.findByText('Awaiting signature')).toBeInTheDocument();
      expect(screen.getByText('1.5 GNOT to g1pp...pppp')).toBeInTheDocument();
      await act(() => record('confirmed', 'ab'));
      expect(screen.queryByText('Awaiting signature')).toBeNull();
    });

    it('follows its state and is marked in the activity of the wallet', async () => {
      const hash = 'ab'.repeat(32);
      await openChat();
      await act(() => record('confirmed', hash));
      expect(await screen.findByText('1.5 GNOT sent')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
      cleanup();

      renderApp(RoutePath.AiHistory);
      fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
      expect(await screen.findByText('From AI chats')).toBeInTheDocument();
      cleanup();

      // The history source reports hashes as base64.
      mocks.walletHistory = [{
        title: 'Today',
        transactions: [
          { ...sendTo(OTHER), hash: btoa(String.fromCharCode(...Array(32).fill(0xab))), amount: { value: '-1.5', denom: 'GNOT' } },
          { ...sendTo(OWNER), hash: 'cd'.repeat(32), title: 'Receive', amount: { value: '2', denom: 'GNOT' } },
        ],
      }];
      renderApp(RoutePath.AiHistory);
      fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
      expect(await screen.findByText('Send 1.5 GNOT')).toBeInTheDocument();
      expect(screen.getByText('Receive 2 GNOT')).toBeInTheDocument();
      expect(screen.getAllByText('AI', { selector: 'button span' })).toHaveLength(1);
      expect(screen.queryByText('From AI chats')).toBeNull();
    });

    describe('that was verified before', () => {
      const RENEWAL = `POST /session-reviews/t1/${PROPOSAL_ID}/renewal`;
      const renewWith = async (display: object): Promise<void> => {
        await openChat(Date.now() - 1000, { verification });
        const { artifact } = proposal(Date.now() + 300_000, display) as { artifact: object };
        replies[RENEWAL] = json({ status: 'renewed', proposal: artifact });
        fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
        await waitFor(() => expect(count(RENEWAL)).toBe(1));
      };

      it('is not signed when it cannot be verified again', async () => {
        mocks.portfolio.gnot = '5';
        await renewWith({});
        expect(await screen.findByText(/I can't confirm this transfer is safe to sign/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
        // Another device may have sent it.
        expect(screen.queryByText(/nothing was sent/i)).toBeNull();
        expect(screen.getByText(/If you already signed it/)).toBeInTheDocument();
        expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Ask a follow-up');
        const send = vi.fn(json({}, 429));
        replies['POST /threads/t1/runs/stream'] = send;
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        expect(String(send.mock.calls[0][0].body)).toContain(`Send 1.5 GNOT to ${OTHER}`);
        fireEvent.click(screen.getByRole('button', { name: 'Send in Wallet' }));
        await waitFor(() => expect(path).toBe(RoutePath.TransferInput));
        expect(requests()).toEqual([]);
      });

      it('is not signed either when only its renewal was verified', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          await openChat(Date.now() - 1000);
          for (const display of [{ verification }, {}]) {
            const { artifact } = proposal(Date.now() + 60_000, display) as { artifact: object };
            replies[RENEWAL] = json({ status: 'renewed', proposal: artifact });
            fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
            await waitFor(() => expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull());
            if ('verification' in display) await act(() => vi.advanceTimersByTimeAsync(61_000));
          }
          expect(await screen.findByText(/I can't confirm this transfer/)).toBeInTheDocument();
          expect(screen.queryByRole('button', { name: 'Review and sign' })).toBeNull();
        }
        finally {
          vi.useRealTimers();
        }
      });

      it('can be signed when it is verified again', async () => {
        await renewWith({ verification });
        expect(await screen.findByRole('button', { name: 'Review and sign' })).toBeEnabled();
        expect(screen.queryByText(/I can't confirm/)).toBeNull();
      });
    });

    describe('that failed', () => {
      const HASH = 'ab'.repeat(32);
      const failWith = (error: string): void => {
        vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.includes('/tx?')
          ? {
              result: {
                hash: btoa(String.fromCharCode(...Array(32).fill(0xab))),
                height: '1',
                tx_result: { ResponseBase: { Error: { '@type': error }, Log: '', Events: null }, GasWanted: '2', GasUsed: '3' },
              },
            }
          : { result: { block_metas: [{ header: { time: '2026-12-24T06:12:10Z' } }] } })));
      };
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it.each([
        ['/std.OutOfGasError', 'run out of gas'],
        ['/std.UnauthorizedError', 'fail'],
      ])('offers to explain %s and to send in the wallet, only for a click', async (error, words) => {
        failWith(error);
        mocks.portfolio.gnot = '5';
        await openChat();
        const send = vi.fn(json({}, 429));
        replies['POST /threads/t1/runs/stream'] = send;
        await act(() => record('failed', HASH));
        await screen.findByText(/^Reason: /);
        const explain = screen.getByText(`Why did it ${words}?`);
        expect(send).not.toHaveBeenCalled();
        fireEvent.click(explain);
        await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
        expect(String(send.mock.calls[0][0].body)).toContain(`Why did this transaction ${words}? Transaction hash: ${HASH}`);
        fireEvent.click(screen.getByText('Send in Wallet instead'));
        await waitFor(() => expect(path).toBe(RoutePath.TransferInput));
        expect(requests()).toEqual([]);
      });

      it('offers no transfer after a call', async () => {
        failWith('/std.UnauthorizedError');
        enable();
        const call = { caller: OWNER, pkg_path: 'gno.land/r/x/dca', func: 'CreateOrder', args: ['77'], send: '', max_deposit: '' };
        const tool = proposal(undefined, { messages: [{ type: '/vm.m_call', value: call }] });
        replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, answer] } });
        renderApp('/ai/chat/t1');
        await screen.findByRole('button', { name: 'Review and sign' });
        await act(() => record('failed', HASH));
        expect(await screen.findByText('Why did it fail?')).toBeInTheDocument();
        expect(screen.queryByText('Send in Wallet instead')).toBeNull();
      });

      it('offers nothing once the chat has gone on', async () => {
        failWith('/std.OutOfGasError');
        enable();
        const later = { type: 'human', id: 'h2', content: 'Thanks' };
        replies['GET /threads/t1/state'] = json({ values: { messages: [human, proposal(), answer, later] } });
        await record('failed', HASH);
        renderApp('/ai/chat/t1');
        expect(await screen.findByText('Failed')).toBeInTheDocument();
        expect(screen.queryByText(/^Why did it/)).toBeNull();
      });
    });

    describe('what comes next', () => {
      const ROUTE = `PUT /session-reviews/t1/${PROPOSAL_ID}`;
      const PRICE = { kind: 'token_price', icon: 'chart', title: 'Check the GNS price', reason: 'why', prompt: 'GNS price?' };
      const ASSETS = { kind: 'assets', icon: 'wallet', title: 'What do I have?', reason: 'why', prompt: 'My assets?' };
      const next_actions = [PRICE, ASSETS];
      const reply = { ...answer, id: 'a2', content: 'It arrived.' };
      const CONTACT = 'Save g1pp...pppp as a contact';
      const gate = (): { open: () => void; opened: Promise<void> } => {
        let open = (): void => undefined;
        const opened = new Promise<void>(resolve => (open = resolve));
        return { open, opened };
      };
      const sign = async (): Promise<void> => {
        settledAt = Date.now();
        await openChat(undefined, { next_actions });
        await screen.findByText('Sent once');
        fireEvent.click(reviewButton());
        await approve();
        await screen.findByText('1.5 GNOT sent');
      };
      const pause = (): Promise<unknown> => act(() => new Promise(resolve => setTimeout(resolve, 30)));
      const openEnded = async (state: string, ...later: object[]): Promise<void> => {
        enable();
        replies['GET /threads/t1/state'] = json({
          values: { messages: [human, proposal(undefined, { next_actions }), ...later] },
        });
        await record(state, 'ab'.repeat(32));
        renderApp('/ai/chat/t1');
        await screen.findByText('smart contract');
        await pause();
      };

      it('shows it below the answer about the result, and not before', async () => {
        const reported = gate();
        const written = gate();
        replies[ROUTE] = async init => reported.opened.then(() => json({ can_continue: true })(init));
        replies['GET /threads/t1/runs'] = json([]);
        const messages = [human, proposal(undefined, { next_actions }), answer, reply];
        replies['POST /threads/t1/runs/stream'] = stream(
          STARTED, sse('values', { messages }, 2), written.opened, sse('end', { status: 'success' }, 3),
        );
        await sign();
        await waitFor(() => expect(count(ROUTE)).toBeGreaterThan(0));
        await pause();
        expect(screen.queryByText(CONTACT)).toBeNull();
        await act(async () => reported.open());
        const text = await screen.findByText('It arrived.');
        expect(screen.queryByText(CONTACT)).toBeNull();
        await act(async () => written.open());
        const next = await screen.findByText(CONTACT);
        expect(text.compareDocumentPosition(next)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(screen.getByText('Check the GNS price')).toBeInTheDocument();
        // Two at most.
        expect(screen.queryByText('What do I have?')).toBeNull();
      });

      it('shows it at once when no answer follows', async () => {
        replies[ROUTE] = json({ can_continue: false });
        await sign();
        expect(await screen.findByText('Check the GNS price', {}, { timeout: 500 })).toBeInTheDocument();
      });

      it('shows it at once when the result cannot be reported', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        replies[ROUTE] = json({}, 503);
        await sign();
        expect(await screen.findByText(CONTACT, {}, { timeout: 500 })).toBeInTheDocument();
      });

      it('does not wait for ever for a report without an end', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          replies[ROUTE] = () => new Promise<Response>(() => undefined);
          await sign();
          await waitFor(() => expect(count(ROUTE)).toBeGreaterThan(0));
          await act(() => vi.advanceTimersByTimeAsync(6_000));
          expect(screen.queryByText(CONTACT)).toBeNull();
          await act(() => vi.advanceTimersByTimeAsync(9_000));
          expect(screen.getByText(CONTACT)).toBeInTheDocument();
        }
        finally {
          vi.useRealTimers();
        }
      });

      it('is there when the chat is opened again', async () => {
        await openEnded('confirmed', answer);
        expect(screen.getByText('Check the GNS price')).toBeInTheDocument();
      });

      it.each(['failed', 'unknown', 'submitted'])('offers nothing for a transaction that is %s', async (state) => {
        await openEnded(state, answer);
        expect(screen.queryByText('Check the GNS price')).toBeNull();
        expect(screen.queryByText(CONTACT)).toBeNull();
      });

      describe('with a card in the same turn', () => {
        const tool = (artifact: object): object =>
          ({ type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact: { chain_id: 'onyx-1', ...artifact } });
        const form = tool({
          kind: 'input_request',
          question: 'How much next?',
          request: 'Swap GNOT',
          fields: [{ type: 'amount', label: 'Amount', unit: 'GNOT', options: [] }],
        });
        const realms = (purpose: string): object => tool({
          kind: 'realms',
          purpose,
          request: 'Show me the realm',
          items: [{ path: 'gno.land/r/gnoswap/router', app: 'GnoSwap', status: 'verified' }],
          not_found: purpose === 'choose' ? [] : ['gno.land/r/gnoswap/routerr'],
        });
        const shortfall = tool({
          kind: 'balance_shortfall',
          account: OWNER,
          recipient: OTHER,
          asset: { path: 'ugnot', symbol: 'GNOT', decimals: 6 },
          required: '500000000',
          available: '412523340',
          shortfall: '87476660',
          reason: 'amount',
        });
        const openWith = async (before: object[], after: object[]): Promise<void> => {
          enable();
          const tools = [...before, proposal(undefined, { next_actions }), ...after];
          replies['GET /threads/t1/state'] = json({ values: { messages: [human, ...tools, answer] } });
          await record('confirmed', 'ab'.repeat(32));
          renderApp('/ai/chat/t1');
          await screen.findByText('smart contract');
          await pause();
        };

        it.each([
          ['a form', form, 'How much next?'],
          ['a choice of a realm', realms('choose'), 'Verified'],
          ['a realm that was not found', realms('not_found'), 'Not verified · realm not found'],
        ])('offers nothing beside %s, wherever it stands', async (_, card, shown) => {
          await openWith([card], []);
          expect(screen.getAllByText(shown).length).toBeGreaterThan(0);
          expect(screen.queryByText(CONTACT)).toBeNull();
          cleanup();
          await openWith([], [card]);
          expect(screen.getAllByText(shown).length).toBeGreaterThan(0);
          expect(screen.queryByText(CONTACT)).toBeNull();
        });

        it('takes a shortfall before the transaction as settled, but not one after it', async () => {
          await openWith([shortfall], []);
          expect(screen.getByText('Short by')).toBeInTheDocument();
          expect(screen.getByText(CONTACT)).toBeInTheDocument();
          cleanup();
          await openWith([], [shortfall]);
          expect(screen.getByText('Short by')).toBeInTheDocument();
          expect(screen.queryByText(CONTACT)).toBeNull();
        });
      });

      it('does not offer the swap again that followed a wrap', async () => {
        const call = (pkg_path: string, func: string, send = ''): object =>
          ({ type: '/vm.m_call', value: { caller: OWNER, pkg_path, func, args: [], send, max_deposit: '' } });
        const tool = proposal(undefined, {
          messages: [call('gno.land/r/gnoland/wugnot', 'Deposit', '100ugnot'), call('gno.land/r/gnoswap/router', 'ExactInSwapRoute')],
          // What was only prepared by it can still be offered.
          next_actions: [
            { ...PRICE, kind: 'swap', title: 'Swap again' },
            { ...PRICE, kind: 'send_token', title: 'Send wugnot', prompt: 'Send 1 gno.land/r/gnoland/wugnot' },
          ],
        });
        enable();
        replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, answer] } });
        await record('confirmed', 'ab'.repeat(32));
        renderApp('/ai/chat/t1');
        expect(await screen.findByText('Send wugnot')).toBeInTheDocument();
        expect(screen.queryByText('Swap again')).toBeNull();
      });
    });

    describe('that the balance does not cover', () => {
      afterEach(() => {
        amounts = {};
      });
      let amounts = {};
      const openShortfall = async (...later: object[]): Promise<void> => {
        enable();
        const artifact = {
          kind: 'balance_shortfall',
          chain_id: 'onyx-1',
          account: OWNER,
          recipient: OTHER,
          asset: { path: 'ugnot', symbol: 'GNOT', decimals: 6 },
          required: '500000000',
          available: '412523340',
          shortfall: '87476660',
          reason: 'amount',
          ...amounts,
        };
        const tool = { type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact };
        replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, answer, ...later] } });
        renderApp('/ai/chat/t1');
        await screen.findByText('Short by');
      };

      it('counts the fee the wallet estimates for this send', async () => {
        await openShortfall();
        // 500 GNOT and the fee of 0.012 GNOT, less what is available.
        expect(await screen.findByText('87.48866 GNOT')).toBeInTheDocument();
        expect(screen.getByText('Network fee included')).toBeInTheDocument();
        const [, , messages] = mocks.createDocument.mock.lastCall ?? [];
        expect(messages).toMatchObject([{ value: { to_address: OTHER } }]);
      });

      it.each([
        ['is estimated', false, '1.011 GNOT'],
        ['cannot be estimated', true, '0.999 GNOT'],
      ])('says what is missing when the balance does not cover the fee either and it %s', async (_, failed, missing) => {
        mocks.balance = 1000;
        if (failed) mocks.networkFee = { ...mocks.networkFee, isSimulateError: true };
        amounts = { required: '1000000', available: '1000', shortfall: '999000' };
        await openShortfall();
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(screen.getByText('Short by').parentElement).toHaveTextContent(missing);
      });

      it.each([
        ['an account that signs to simulate', false, []],
        ['an older card', true, [{ type: 'human', id: 'h2', content: 'Thanks' }]],
      ])('simulates nothing for %s', async (_, initialized, later) => {
        mocks.initialized = initialized;
        await openShortfall(...later);
        await act(() => new Promise(resolve => setTimeout(resolve, 20)));
        expect(mocks.createDocument).not.toHaveBeenCalled();
        expect(screen.getByText('87.47666 GNOT')).toBeInTheDocument();
      });
    });
  });

  describe('a check that could not run', () => {
    const openStopped = async (artifact: object = {}, ...later: object[]): Promise<void> => {
      enable();
      const tool = {
        type: 'tool',
        status: 'success',
        id: 'card-1',
        content: '{}',
        artifact: {
          kind: 'verification_stopped', chain_id: 'onyx-1', account: OWNER, reason: 'timeout', transfer: true, ...artifact,
        },
      };
      replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, answer, ...later] } });
      renderApp('/ai/chat/t1');
      await screen.findByText('Could not verify on-chain');
    };

    it('asks the same again only for a click', async () => {
      await openStopped();
      expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Ask something else');
      const send = vi.fn(json({}, 429));
      replies['POST /threads/t1/runs/stream'] = send;
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
      expect(send).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(String(send.mock.calls[0][0].body)).toContain('What is Gno?');
    });

    it('does not ask again about a hash in a request that was sent before', async () => {
      const content = `Why did ${'ab'.repeat(32)} fail?`;
      await openStopped();
      cleanup();
      const artifact = { kind: 'verification_stopped', chain_id: 'onyx-1', account: OWNER, reason: 'timeout', transfer: true };
      const tool = { type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact };
      replies['GET /threads/t1/state'] = json({ values: { messages: [{ ...human, content }, tool, answer] } });
      renderApp('/ai/chat/t1');
      const send = vi.fn(json({}, 429));
      replies['POST /threads/t1/runs/stream'] = send;
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(String(send.mock.calls[0][0].body)).toContain(content);
    });

    it('only offers the request again after a transaction of the same request', async () => {
      const first = {
        type: 'tool',
        name: 'prepare_transaction',
        status: 'success',
        id: 'tool-1',
        content: '{}',
        artifact: {
          id: PROPOSAL_ID,
          kind: 'unsigned_transaction',
          chain_id: 'onyx-1',
          from_address: OWNER,
          expires_at: new Date(Date.now() - 1000).toISOString(),
          messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OTHER, amount: '1ugnot' } }],
        },
      };
      await openStopped({}, first);
      const send = vi.fn(json({}, 429));
      replies['POST /threads/t1/runs/stream'] = send;
      await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(screen.getByRole('textbox')).toHaveValue('What is Gno?');
      expect(send).not.toHaveBeenCalled();
    });

    it('opens the list to send from in the wallet', async () => {
      await openStopped();
      fireEvent.click(screen.getByRole('button', { name: 'Send in Wallet' }));
      await waitFor(() => expect(path).toBe(RoutePath.WalletSearch));
    });

    it('has no buttons in an older turn', async () => {
      await openStopped({}, { type: 'human', id: 'h2', content: 'Thanks' });
      expect(screen.queryByRole('button', { name: /Try again|Send in Wallet/ })).toBeNull();
    });
  });

  it('leaves AI screens when the beta is turned off in another window', async () => {
    enable();
    replies['POST /threads/search'] = json([]);
    renderApp(RoutePath.AiHistory);
    await screen.findByText('No chats yet.');
    await act(() => chrome.storage.local.set({ ADENA_LABS_AI_ENABLED: false, ADENA_AI_MODE: false }));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to AI mode' })).toBeNull();
  });

  describe('a request while another window changes what allows it', () => {
    const tokenKeys = (): string[] => [...areas.session.keys()].filter(key => key.startsWith('ADENA_AI_TOKEN:'));
    const signedIn = async (): Promise<void> => {
      enable();
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      await waitFor(() => expect(tokenKeys()).toHaveLength(1));
      calls = [];
    };

    // Changed behind the back of the fake storage: no event reaches this page.
    it.each<[string, () => unknown]>([
      ['Labs was turned off', () => {
        areas.local.set('ADENA_LABS_AI_ENABLED', false);
        areas.local.set('ADENA_AI_CONSENTS', []);
      }],
      ['this account was removed', () => areas.local.set('ADENA_AI_CONSENTS', [OTHER])],
    ])('does not leave with its token once %s, and the chat goes away without an error', async (_name, change) => {
      await signedIn();
      const shown: (string | null)[] = [];
      const observer = new MutationObserver(() => {
        const text = document.body.textContent;
        if (text?.includes('signed out') || text?.includes('Something went wrong')) shown.push(text);
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      change();
      await ask();
      await waitFor(() => expect(screen.queryByText('smart contract')).toBeNull());
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      observer.disconnect();
      expect(calls).toEqual([]);
      expect(shown).toEqual([]);
    });

    it('does not leave with its token once the wallet is locked, and shows no error after the lock is heard of', async () => {
      await signedIn();
      const password = areas.session.get('ENCRYPTED_PASSWORD');
      areas.session.delete('ENCRYPTED_PASSWORD');
      await ask();
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      expect(calls).toEqual([]);
      areas.session.set('ENCRYPTED_PASSWORD', password);
      await act(() => chrome.storage.session.remove('ENCRYPTED_PASSWORD'));
      await waitFor(() => expect(path).toBe(RoutePath.Wallet));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(calls).toEqual([]);
    });

    it('does not reconnect to an answer once Labs was turned off', async () => {
      enable();
      let drop = (): void => undefined;
      replies['POST /threads/t1/runs/stream'] = stream(STARTED, new Promise<void>(resolve => (drop = resolve)));
      renderApp();
      await ask();
      await waitFor(() => expect(count('POST /threads/t1/runs/stream')).toBe(1));
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      calls = [];
      areas.local.set('ADENA_LABS_AI_ENABLED', false);
      await act(async () => drop());
      expect(await screen.findByText('Wallet home', undefined, { timeout: 5_000 })).toBeInTheDocument();
      expect(calls).toEqual([]);
    });

    it('does not ask for a sign-in once the wallet is locked', async () => {
      enable();
      areas.session.set('ENCRYPTED_PASSWORD', 'x');
      const get = chrome.storage.session.get.bind(chrome.storage.session);
      // Locked after the look for a token, which comes right before the sign-in.
      vi.spyOn(chrome.storage.session, 'get').mockImplementation((async (keys: string) => {
        const values = await get(keys);
        if (keys?.startsWith?.('ADENA_AI_TOKEN:')) areas.session.delete('ENCRYPTED_PASSWORD');
        return values;
      }) as never);
      renderApp();
      await screen.findByRole('textbox');
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      expect(calls).toEqual([]);
    });
  });

  // The events of one read reach the screen with no time to render in between.
  it.each([60, 400])('shows an answer of which %i deltas arrive at once', async (total) => {
    enable();
    // Without `act`, updates are scheduled the way a browser does it.
    const globals = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const actEnvironment = globals.IS_REACT_ACT_ENVIRONMENT;
    globals.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const deltas = Array.from({ length: total }, (_, index) =>
        sse('messages', [{ type: 'AIMessageChunk', id: 'a1', content: `word${index} ` }, {}], index + 2));
      const rest = [
        sse('values', { messages: [human, answer] }, total + 2),
        sse('end', { status: 'success' }, total + 3),
      ];
      replies['POST /threads/t1/runs/stream'] = stream(STARTED, [...deltas, ...rest].join(''));
      renderApp(RoutePath.AiChat.replace('/:threadId?', ''));
      await ask();

      await vi.waitFor(
        () => expect(document.body.textContent).toMatch(/smart contract|Something went wrong/),
        { timeout: 3_000 },
      );
      expect(document.body.textContent).not.toContain('Something went wrong');
    }
    finally {
      globals.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    }
  });

  describe('a realm card with a purpose', () => {
    const ROUTER = 'gno.land/r/gnoswap/v1/router';
    const POOL = 'gno.land/r/gnoswap/v1/pool';
    const call = (path: string, title = 'Swap'): object => ({
      hash: 'h',
      type: 'CONTRACT_CALL',
      title,
      status: 'SUCCESS',
      calledRealms: [path],
      amount: { value: '0', denom: 'ugnot' },
    });
    const history = (transactions: object[], hasNext = false): void => {
      mocks.history.mockResolvedValue({ page: { hasNext, cursor: null }, transactions });
    };
    const openCard = async (card: object, text = 'Tell me about the router'): Promise<void> => {
      enable();
      const tool = {
        type: 'tool',
        status: 'success',
        id: 'card-1',
        content: '{}',
        artifact: { chain_id: 'onyx-1', kind: 'realms', not_found: [], ...card },
      };
      replies['GET /threads/t1/state'] = json({ values: { messages: [{ ...human, content: text }, tool, answer] } });
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
    };
    const captured = (): { bodies: string[] } => {
      const sent = { bodies: [] as string[] };
      replies['POST /threads/t1/runs/stream'] = (init) => {
        sent.bodies.push(String(init.body));
        return stream(STARTED, FINISHED)(init);
      };
      return sent;
    };
    const textOf = (body: string): string => JSON.parse(body).input.messages[0].content;

    it('shows one realm with its links, its use and what comes next', async () => {
      history([call(ROUTER), call(ROUTER), { ...call(ROUTER), status: 'FAIL' }]);
      await openCard({
        purpose: 'info',
        items: [{ path: ROUTER, app: 'GnoSwap', status: 'verified' }],
        links: { website: 'https://gnoswap.io' },
        next: [{ title: 'Swap GNOT', reason: 'Trade on it', prompt: 'Swap 1 GNOT' }],
      });
      expect(screen.getByText('Verified on-chain')).toHaveStyle({ color: theme.green._5 });
      expect(await screen.findByText('2 times')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Website' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'GnoScan' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Docs' })).toBeNull();
      const sent = captured();
      fireEvent.click(screen.getByRole('button', { name: /Trade on it/ }));
      await waitFor(() => expect(textOf(sent.bodies[0])).toBe('Swap 1 GNOT'));
    });

    const choose = {
      purpose: 'choose',
      request: 'Show me the realm',
      items: [
        { path: ROUTER, app: 'GnoSwap', status: 'verified' },
        { path: POOL, app: 'GnoSwap', status: null },
        { path: 'gno.land/r/gnoswapp/v1/router', app: null, status: 'look_alike' },
      ],
    };

    it('marks only what the catalog holds green, and says how often each was used', async () => {
      history([call(ROUTER)]);
      await openCard(choose);
      expect(await screen.findByText('GnoSwap · used once')).toBeInTheDocument();
      expect(screen.getByText('Exists on-chain · GnoSwap · never used')).toBeInTheDocument();
      expect(screen.getByText('Not in registry · similar name')).toBeInTheDocument();
      expect(screen.getAllByText('Verified')).toHaveLength(1);
      expect(screen.getByText('Verified')).toHaveStyle({ color: theme.green._5 });
      expect(screen.getByText('Look-alike')).toHaveStyle({ color: theme.red._8 });
    });

    it.each([
      ['not all of it was read', [call(ROUTER)], true],
      ['a run is in it', [call(ROUTER), call(ROUTER, 'Run')], false],
    ])('never says never used when %s', async (_, transactions, hasNext) => {
      history(transactions, hasNext);
      await openCard(choose);
      await screen.findByText(/GnoSwap · used/);
      expect(screen.queryByText(/never used/)).toBeNull();
    });

    it.each([
      ['with', 'Show me the realm', `Show me the realm\n\nRealm: ${POOL}`],
      ['without', undefined, `Use ${POOL}`],
    ])('sends the same for a choice and a pasted path, %s a request', async (_, request, message) => {
      await openCard({ ...choose, request });
      const sent = captured();
      const composer = screen.getByPlaceholderText('Paste a realm path');
      fireEvent.change(composer, { target: { value: ` ${POOL} ` } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(sent.bodies).toHaveLength(1));
      expect(textOf(sent.bodies[0])).toBe(message);
      cleanup();
      await openCard({ ...choose, request });
      const picked = captured();
      fireEvent.click(screen.getByText(POOL));
      await waitFor(() => expect(picked.bodies).toHaveLength(1));
      expect(textOf(picked.bodies[0])).toBe(message);
    });

    it('sends a pasted path on its own when the request holds a seed phrase', async () => {
      await openCard({ ...choose, request: `${'abandon '.repeat(11)}about` });
      const sent = captured();
      const composer = screen.getByPlaceholderText('Paste a realm path');
      fireEvent.change(composer, { target: { value: POOL } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await waitFor(() => expect(sent.bodies).toHaveLength(1));
      expect(textOf(sent.bodies[0])).toBe(POOL);
    });

    it('says why a choice that would repeat a seed phrase is not sent', async () => {
      await openCard({ ...choose, request: `${'abandon '.repeat(11)}about` });
      const sent = captured();
      const composer = screen.getByPlaceholderText('Paste a realm path');
      fireEvent.change(composer, { target: { value: 'half a draft' } });
      fireEvent.click(screen.getByText(POOL));
      expect(screen.getByRole('alert')).toHaveTextContent('This request holds a seed phrase, so it was not sent.');
      expect(composer).toHaveValue('half a draft');
      await act(() => new Promise(resolve => setTimeout(resolve, 20)));
      expect(sent.bodies).toEqual([]);
    });

    it('puts the pasted path back when the message is refused', async () => {
      await openCard(choose);
      replies['POST /threads/t1/runs/stream'] = json({}, 422);
      const composer = screen.getByPlaceholderText('Paste a realm path');
      fireEvent.change(composer, { target: { value: POOL } });
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await screen.findByRole('alert');
      expect(composer).toHaveValue(POOL);
    });

    it('tells a missing realm and what is close to it', async () => {
      await openCard({
        purpose: 'not_found',
        request: 'Show the realm',
        items: [
          { path: 'gno.land/r/gnoswap/v1/poo1', app: null, status: null },
          { path: 'gno.land/r/demo/pools', app: null, status: 'verified' },
        ],
        not_found: [POOL],
      });
      expect(screen.getByText('Not verified · realm not found')).toBeInTheDocument();
      expect(screen.getByText('Not found')).toHaveStyle({ color: theme.red._4 });
      expect(screen.getByText('No realm at this path on Onyx')).toBeInTheDocument();
      expect(screen.getByText('Exists on-chain · 1 character different')).toBeInTheDocument();
      expect(screen.getByText('Exists on-chain · similar name')).toBeInTheDocument();
      expect(screen.getAllByText('Verified')).toHaveLength(1);
    });

    it('says what a pasted path sends when there is nothing to choose', async () => {
      await openCard({ purpose: 'not_found', request: 'Show the realm', items: [], not_found: [POOL] });
      expect(screen.getByText('Choosing or pasting a realm sends: Show the realm')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Paste a realm path')).toBeInTheDocument();
    });
  });

  describe('the price card of a quote', () => {
    const quote = {
      kind: 'token_price',
      chain_id: 'onyx-1',
      asset: 'gno-land',
      symbol: 'GNOT',
      currency: 'USD',
      price: '0.5',
      price_at: '2026-12-23T09:00:00Z',
      change_24h_percent: 0.72,
      stale: false,
      provider: 'CMC',
      source_chain: 'onyx-1',
      history: {
        days: 7,
        source: 'GnoSwap',
        points: [{ at: '2026-12-17T00:00:00Z', price: '0.4' }, { at: '2026-12-23T00:00:00Z', price: '0.5' }],
      },
    };
    const openQuote = async (artifact: object): Promise<void> => {
      enable();
      mocks.portfolio.gnot = '412.5';
      const tool = { type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact };
      replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, answer] } });
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
    };

    it('shows the holding, its worth, the line of the price and what can be asked', async () => {
      await openQuote(quote);
      expect(screen.getByText('412.5 GNOT')).toBeInTheDocument();
      expect(screen.getByText('$206.25')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'GNOT price, last 7 days, trending up' })).toBeInTheDocument();
      expect(screen.queryByText(/^As of|^Source/)).toBeNull();
      let body = '';
      replies['POST /threads/t1/runs/stream'] = (init) => {
        body = String(init.body);
        return stream(STARTED, FINISHED)(init);
      };
      expect(screen.getByRole('button', { name: 'Swap GNOT' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'GnoScan' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Buy GNOT' }));
      await waitFor(() => expect(body).toContain('Where can I buy GNOT?'));
    });

    it('offers nothing and holds nothing for a token the wallet does not list', async () => {
      await openQuote({ ...quote, asset: 'gno.land/r/x/gns.GNS', symbol: 'GNS', history: undefined });
      expect(screen.getByText('GNS price · 24h')).toBeInTheDocument();
      expect(screen.getByText('gno.land/r/x/gns.GNS')).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: /price, last/ })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Buy GNOT' })).toBeNull();
      // The holding and its worth are unknown, which is not the same as none.
      expect(screen.getAllByText('-')).toHaveLength(2);
    });
  });

  it('names the requests a week and how long chats are kept before anything is shared', async () => {
    enable([]);
    renderApp();
    expect(await screen.findByText('30 free requests a week. Switch back anytime.')).toBeInTheDocument();
    expect(screen.getByText(/saved names you send to.*IP address go to Onbloc.*OpenAI.*kept for 30 days and may be reviewed/)).toBeInTheDocument();
    expect(screen.getByText(/or a schedule once within its limits\.$/)).toBeInTheDocument();
    expect(screen.getByText(/Never enter your seed phrase/)).toBeInTheDocument();
  });

  it('shows the deposit address under the exchanges without asking the AI', async () => {
    enable();
    const tool = {
      type: 'tool',
      status: 'success',
      id: 'card-1',
      content: '{}',
      artifact: {
        kind: 'exchanges', chain_id: 'onyx-1', source_chain: 'onyx-1', items: [{ name: 'KuCoin', url: 'https://www.kucoin.com/x' }],
      },
    };
    const listed = { type: 'ai', id: 'a2', content: 'GNOT is listed on these exchanges.' };
    replies['GET /threads/t1/state'] = json({ values: { messages: [human, tool, listed] } });
    renderApp('/ai/chat/t1');
    const text = await screen.findByText(listed.content);
    const exchange = screen.getByRole('button', { name: /KuCoin/ });
    // The sentence of the answer comes first, above the exchanges it speaks of.
    expect(text.compareDocumentPosition(exchange) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(listed.content)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Show my deposit address' }));
    expect(screen.getByText(OWNER)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show my deposit address' })).toBeNull();
    expect(calls.some(call => call.includes('/runs') || call === 'POST /threads')).toBe(false);
  });

  it('says in the history what came of a chat, from the records of this device', async () => {
    enable();
    const now = new Date().toISOString();
    const listed = (id: string, status = 'idle'): object =>
      ({ thread_id: id, created_at: now, updated_at: now, status, metadata: { title: `Chat ${id}` } });
    replies['POST /threads/search'] = json([listed('t1'), listed('t2'), listed('t3', 'busy')]);
    const record = (threadId: string): object => ({
      id: threadId,
      proposalId: PROPOSAL_ID,
      chainId: 'onyx-1',
      owner: OWNER,
      state: 'confirmed',
      items: [{ kind: 'send', to: OTHER, amount: '1ugnot' }],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      threadId,
    });
    areas.local.set('ADENA_AI_ACTIVITY', [record('t1'), record('t3')]);
    renderApp(RoutePath.AiHistory);
    const line = await screen.findByText(/^Sent · confirmed \d/);
    expect(line.closest('button')).toHaveTextContent('Chat t1');
    expect(line).toHaveStyle({ color: theme.green._5 });
    expect(screen.getByText('Chat t2').closest('button')?.textContent).toBe('Chat t2');
    // A running answer says so instead.
    expect(screen.getByText('Chat t3').closest('button')).toHaveTextContent('Answering...');
    expect(screen.getAllByText(/^Sent · confirmed/)).toHaveLength(1);
  });

  describe('AI mode as a full page', () => {
    const HANDOFF = 'ADENA_AI_TAB_HANDOFF:';
    const tabs = { create: vi.fn(async (_tab: { url: string }) => ({})) };
    beforeEach(() => {
      tabs.create.mockClear();
      Object.assign(chrome, { tabs });
      vi.spyOn(window, 'close').mockImplementation(() => undefined);
    });
    afterEach(() => {
      window.history.replaceState(null, '', '/');
      vi.restoreAllMocks();
    });
    const asTab = (search = '?view=tab'): void => window.history.replaceState(null, '', `/popup.html${search}`);
    const composer = (): HTMLElement => screen.getByRole('textbox', { name: 'Message Adena AI' });
    const openPage = (): HTMLElement => screen.getByRole('button', { name: 'Open in full page' });
    const openedUrl = (path: string): object => ({
      url: expect.stringMatching(new RegExp(`^${TEST_ORIGIN}/popup\\.html\\?view=tab&handoff=[\\w-]+#${path}$`)),
    });
    const handoffKeys = (): string[] => [...areas.session.keys()].filter(key => key.startsWith(HANDOFF));
    const handoffs = (): unknown[] => handoffKeys().map(key => areas.session.get(key));
    /** The query of the tab the nth launch opened. */
    const openedSearch = (launch = 0): string => new URL(tabs.create.mock.calls[launch][0].url).search;
    const launch = async (text: string): Promise<void> => {
      const launched = tabs.create.mock.calls.length;
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      fireEvent.change(composer(), { target: { value: text } });
      fireEvent.click(openPage());
      await waitFor(() => expect(tabs.create).toHaveBeenCalledTimes(launched + 1));
      cleanup();
    };

    it('opens the home in a tab with what is typed', async () => {
      enable();
      renderApp();
      fireEvent.change(await screen.findByRole('textbox', { name: 'Message Adena AI' }), { target: { value: 'half a question' } });
      fireEvent.click(openPage());
      await waitFor(() => expect(tabs.create).toHaveBeenCalledWith(openedUrl('/wallet')));
      expect(handoffs()).toMatchObject([{ path: '/wallet', text: 'half a question' }]);
    });

    it('takes over what was typed on the home', async () => {
      enable();
      renderApp();
      fireEvent.change(await screen.findByRole('textbox', { name: 'Message Adena AI' }), { target: { value: 'half a question' } });
      fireEvent.click(openPage());
      await waitFor(() => expect(tabs.create).toHaveBeenCalled());
      cleanup();
      asTab(openedSearch());
      renderApp();
      await waitFor(() => expect(composer()).toHaveValue('half a question'));
      expect(handoffKeys()).toEqual([]);
    });

    it('opens a chat in a tab, and hands over no seed phrase', async () => {
      enable();
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      fireEvent.change(composer(), { target: { value: `${'abandon '.repeat(11)}about` } });
      fireEvent.click(openPage());
      await waitFor(() => expect(tabs.create).toHaveBeenCalledWith(openedUrl('/ai/chat/t1')));
      expect(handoffs()).toMatchObject([{ path: '/ai/chat/t1', text: '' }]);
    });

    it('takes over the text once, without the button and without a new run', async () => {
      // The key of the account is read from what the first page hands over.
      enable();
      await launch('half a question');
      asTab(openedSearch());
      calls = [];
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      await waitFor(() => expect(composer()).toHaveValue('half a question'));
      expect(screen.queryByRole('button', { name: 'Open in full page' })).toBeNull();
      expect(handoffKeys()).toEqual([]);
      expect(calls.filter(call => call.startsWith('POST') && call.includes('/runs'))).toEqual([]);
    });

    it('keeps the text of each launch for its own tab', async () => {
      enable();
      await launch('the first');
      await launch('the second');
      // A tab of another launch, or of none, takes nothing.
      for (const search of ['?view=tab', '?view=tab&handoff=other']) {
        asTab(search);
        renderApp('/ai/chat/t1');
        await screen.findByText('smart contract');
        expect(composer()).toHaveValue('');
        cleanup();
      }
      expect(handoffKeys()).toHaveLength(2);
      for (const [index, text] of ['the first', 'the second'].entries()) {
        asTab(openedSearch(index));
        renderApp('/ai/chat/t1');
        await screen.findByText('smart contract');
        await waitFor(() => expect(composer()).toHaveValue(text));
        cleanup();
      }
      expect(handoffKeys()).toEqual([]);
    });

    it('leaves what was handed over for another account', async () => {
      enable();
      asTab('?view=tab&handoff=theirs');
      areas.session.set(`${HANDOFF}theirs`, { accountKey: 'another', path: '/ai/chat/t1', text: 'theirs', at: Date.now() });
      const get = vi.spyOn(chrome.storage.session, 'get');
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      await waitFor(() => expect(get).toHaveBeenCalledWith(`${HANDOFF}theirs`));
      expect(composer()).toHaveValue('');
      expect(handoffKeys()).toEqual([`${HANDOFF}theirs`]);
    });

    it('drops an entry no tab read in time at the next launch', async () => {
      enable();
      areas.session.set(`${HANDOFF}old`, { accountKey: 'another', path: '/wallet', text: 'old', at: Date.now() - 60_001 });
      await launch('half a question');
      expect(handoffs()).toMatchObject([{ text: 'half a question' }]);
    });
  });

  describe('what the answer cards lead to', () => {
    const toolOf = (artifact: object): object =>
      ({ type: 'tool', status: 'success', id: 'card-1', content: '{}', artifact: { chain_id: 'onyx-1', ...artifact } });
    const openThread = async (messages: object[]): Promise<{ sent: string[] }> => {
      enable();
      replies['GET /threads/t1/state'] = json({ values: { messages } });
      const sent: string[] = [];
      replies['POST /threads/t1/runs/stream'] = (init) => {
        sent.push(JSON.parse(String(init.body)).input.messages[0].content);
        return stream(STARTED, FINISHED)(init);
      };
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      return { sent };
    };

    it('puts the text above the alternatives and asks only from the ones that need the AI', async () => {
      const card = toolOf({ kind: 'alternatives', items: ['exchanges', 'deposit_address', 'capabilities'] });
      const { sent } = await openThread([human, card, answer]);
      const choice = screen.getByRole('button', { name: /Buy GNOT on an exchange/ });
      expect(screen.getByText('smart contract').compareDocumentPosition(choice) & Node.DOCUMENT_POSITION_FOLLOWING)
        .toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: /Show my deposit address/ }));
      expect(screen.getByText(OWNER)).toBeInTheDocument();
      expect(sent).toEqual([]);
      fireEvent.click(choice);
      await waitFor(() => expect(sent).toEqual(['Where can I buy GNOT?']));
    });

    it('offers where to buy GNOT under the deposit answer of the wallet', async () => {
      enable();
      mocks.portfolio.gnot = '0';
      renderApp();
      fireEvent.click(await screen.findByText('Deposit GNOT to get started'));
      fireEvent.click(await screen.findByRole('button', { name: 'Where can I buy GNOT?' }));
      await waitFor(() => expect(calls).toContain('POST /threads/t1/runs/stream'));
    });

    const MISSING = 'gno.land/r/demo/missing';
    const ROUTER = 'gno.land/r/gnoswap/v1/router';
    const notFound = toolOf({
      kind: 'realms',
      purpose: 'not_found',
      request: 'What functions does have?',
      items: [{ path: ROUTER, app: 'GnoSwap', status: 'verified' }],
      not_found: [MISSING],
    });
    const asked = { ...human, content: `What functions does https://${MISSING} have?` };

    it.each<[string, () => void]>([
      ['chosen', (): void => {
        fireEvent.click(screen.getByText(ROUTER));
      }],
      ['pasted', (): void => {
        const input = screen.getByRole('textbox');
        fireEvent.change(input, { target: { value: ROUTER } });
        fireEvent.keyDown(input, { key: 'Enter' });
      }],
    ])('sends the question with the %s realm in place of the wrong one', async (_, pick) => {
      const { sent } = await openThread([asked, notFound, answer]);
      expect(screen.queryByText(/^Choosing or pasting a realm sends/)).toBeNull();
      pick();
      await waitFor(() => expect(sent).toEqual([`What functions does ${ROUTER} have?`]));
    });

    const now = new Date().toISOString();
    const MARKED = { wallet_result: { state: 'viewed' } };
    const listed = (id: string, metadata: object = {}): object =>
      ({ thread_id: id, created_at: now, updated_at: now, status: 'idle', metadata: { title: `Chat ${id}`, ...metadata } });
    const sentRecord = {
      id: 't1',
      proposalId: PROPOSAL_ID,
      chainId: 'onyx-1',
      owner: OWNER,
      state: 'confirmed',
      items: [{ kind: 'send', to: OTHER, amount: '1ugnot' }],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      threadId: 't1',
    };

    it('shows the line of the thread for a chat this device has no record of', async () => {
      enable();
      replies['POST /threads/search'] = json([
        listed('t1', MARKED),
        listed('t2', MARKED),
        listed('t3', { ...MARKED, 'wallet_tx.confirmed.p': { at: 1, action: 'call', func: 'Deposit' } }),
        listed('t4'),
      ]);
      areas.local.set('ADENA_AI_ACTIVITY', [sentRecord]);
      renderApp(RoutePath.AiHistory);
      const row = (id: string): HTMLElement | null => screen.getByText(`Chat ${id}`).closest('button');
      expect(await screen.findByText('Called Deposit · confirmed')).toHaveStyle({ color: theme.green._5 });
      expect(row('t1')).toHaveTextContent(/Sent · confirmed/);
      expect(row('t2')).toHaveTextContent('Viewed · no action taken');
      expect(row('t4')?.textContent).toBe('Chat t4');
    });

    it('says nothing of a chat where something without a record was approved', async () => {
      enable();
      replies['POST /threads/search'] = json([
        listed('t2', { ...MARKED, wallet_acted: true }),
        listed('t3', MARKED),
      ]);
      renderApp(RoutePath.AiHistory);
      const row = (id: string): HTMLElement | null => screen.getByText(`Chat ${id}`).closest('button');
      await waitFor(() => expect(row('t3')).toHaveTextContent('Viewed · no action taken'));
      expect(row('t2')?.textContent).toBe('Chat t2');
    });

    it('shows what another device sent after it was declined here', async () => {
      enable();
      const declinedAt = Date.now() - 60_000;
      replies['POST /threads/search'] = json([
        listed('t1', { ...MARKED, [`wallet_tx.confirmed.${PROPOSAL_ID}`]: { at: declinedAt + 1, action: 'send' } }),
        listed('t2', { ...MARKED, 'wallet_tx.submitted.p2': { at: declinedAt - 1 } }),
      ]);
      const declined = { ...sentRecord, state: 'rejected', createdAt: declinedAt, updatedAt: declinedAt };
      areas.local.set('ADENA_AI_ACTIVITY', [declined, { ...declined, id: 't2', proposalId: 'p2', threadId: 't2' }]);
      renderApp(RoutePath.AiHistory);
      const row = (id: string): HTMLElement | null => screen.getByText(`Chat ${id}`).closest('button');
      await waitFor(() => expect(row('t1')).toHaveTextContent(/Sent · confirmed/));
      expect(row('t2')).toHaveTextContent('Not sent');
    });

    it('reads the pages again when a result written late moves a chat past them', async () => {
      enable();
      const start = Date.parse(now);
      // Pages by the time the service keeps, which a write moves.
      const times = Array.from({ length: 21 }, (_, index) => ({ id: `t${index + 1}`, at: start - (index + 1) * 1000 }));
      const newestFirst = (): typeof times => [...times].sort((a, b) => b.at - a.at);
      replies['POST /threads/search'] = async (init) => {
        const { offset = 0, limit } = JSON.parse(String(init.body));
        return json(newestFirst().slice(offset, offset + limit).map(({ id }) => listed(id, MARKED)))(init);
      };
      replies['GET /threads/t21'] = json(listed('t21', MARKED));
      replies['PATCH /threads/t21'] = (init) => {
        times[20].at = start;
        return json({})(init);
      };
      renderApp(RoutePath.AiHistory);
      await screen.findByText('Chat t20');
      expect(screen.queryByText('Chat t21')).toBeNull();

      await chrome.storage.local.set({
        ADENA_AI_ACTIVITY: [{ ...sentRecord, threadId: 't21' }],
      });
      await waitFor(() => expect(calls).toContain('PATCH /threads/t21'));
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
      await screen.findByText('Chat t21');
      expect(screen.getAllByText(/^Chat t/)).toHaveLength(21);
    });

    it('writes what this device sent on the thread of the chat', async () => {
      enable();
      let written: unknown;
      replies['GET /threads/t1'] = json(listed('t1', MARKED));
      replies['PATCH /threads/t1'] = (init) => {
        written = JSON.parse(String(init.body));
        return json({})(init);
      };
      areas.local.set('ADENA_AI_ACTIVITY', [sentRecord]);
      renderApp(RoutePath.AiHistory);
      await waitFor(() => expect(written).toEqual({
        metadata: { [`wallet_tx.confirmed.${PROPOSAL_ID}`]: { at: sentRecord.updatedAt, action: 'send' } },
      }));
    });
  });

  describe('text that no input has taken', () => {
    const goTo = async (id: string): Promise<void> => {
      fireEvent.click(screen.getByRole('button', { name: 'History' }));
      fireEvent.click(await screen.findByText(`Chat ${id}`));
      await waitFor(() => expect(path).toBe(`/ai/chat/${id}`));
      await screen.findByText('smart contract');
    };
    const settle = (finish: () => void): Promise<void> => act(async () => {
      finish();
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    beforeEach(() => {
      const now = new Date().toISOString();
      enable();
      replies['POST /threads/search'] = json(['t1', 't2'].map(id => (
        { thread_id: id, created_at: now, updated_at: now, status: 'idle', metadata: { title: `Chat ${id}` } })));
      replies['GET /threads/t2'] = json({ thread_id: 't2' });
      replies['GET /threads/t2/state'] = json({ values: { messages: [human, answer] } });
    });

    it('waits for an empty input when a new chat keeps what was typed', async () => {
      renderApp('/ai/chat');
      await screen.findByRole('textbox');
      let found = (): void => undefined;
      mocks.addressBookRead = new Promise<void>(resolve => (found = resolve));
      await ask('pay jin');
      await goTo('t2');
      await settle(found);
      expect(screen.getByRole('textbox')).toHaveValue('');

      replies['GET /threads/t2'] = json({}, 404);
      await ask('And Gno.land?');
      fireEvent.click(await screen.findByRole('button', { name: 'Start a new chat' }));
      await waitFor(() => expect(path).toBe('/ai/chat'));
      expect(screen.getByRole('textbox')).toHaveValue('And Gno.land?');
      fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
      await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('pay jin'));
    });

    it('is offered in its own chat only, when it was refused after that was left', async () => {
      renderApp('/ai/chat/t1');
      await screen.findByText('smart contract');
      let refuse = (): void => undefined;
      const waiting = new Promise<void>(resolve => (refuse = resolve));
      replies['POST /threads/t1/runs/stream'] = async init => waiting.then(() => json({}, 422)(init));
      await ask('And Gno.land?');
      await waitFor(() => expect(count('POST /threads/t1/runs/stream')).toBe(1));
      fireEvent.click(screen.getByRole('button', { name: 'History' }));
      const other = await screen.findByText('Chat t2');
      await settle(refuse);
      fireEvent.click(other);
      await screen.findByText('smart contract');
      expect(screen.getByRole('textbox')).toHaveValue('');
      await goTo('t1');
      expect(screen.getByRole('textbox')).toHaveValue('And Gno.land?');
    });
  });
});
