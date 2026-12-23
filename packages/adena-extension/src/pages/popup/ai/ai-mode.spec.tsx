const mocks = vi.hoisted(() => ({
  account: null as unknown,
  chainId: 'onyx-1',
  sign: vi.fn(),
  signWithLedger: vi.fn(),
  openLedger: vi.fn(),
  portfolio: { gnot: null as string | null },
  history: vi.fn(async () => ({ page: { hasNext: false, cursor: null }, transactions: [] })),
}));

vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => {
    const address = (mocks.account as { address: string }).address;
    return { currentAccount: mocks.account, currentAddress: address, currentFundingAddress: address };
  },
}));
vi.mock('@hooks/use-network', () => ({
  useNetwork: (): unknown => ({
    currentNetwork: { chainId: mocks.chainId, networkId: mocks.chainId, networkName: 'Onyx' },
  }),
}));
vi.mock('@hooks/use-context', () => ({
  useWalletContext: (): unknown => ({ wallet: { accounts: [mocks.account] } }),
  useAdenaContext: (): unknown => ({
    transactionService: { signArbitraryDoc: mocks.sign, signArbitraryDocWithLedger: mocks.signWithLedger },
    transactionHistoryService: { supported: true, fetchAllTransactionHistory: mocks.history },
  }),
}));
vi.mock('@hooks/use-account-chain-addresses', () => ({
  useAccountChainAddresses: (): unknown =>
    [{ chain: { chainGroup: 'gno' }, address: (mocks.account as { address: string }).address }],
}));
vi.mock('@hooks/use-account-name', () => ({ useAccountName: (): unknown => ({ accountNames: {} }) }));
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));
vi.mock('@hooks/wallet/use-home-lifecycle', () => ({ useHomeLifecycle: vi.fn() }));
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
    tokenPrices: {},
    portfolioValue: null,
    headline: { mode: 'native', loading: true },
    mainBalanceValue: '',
  }),
}));
vi.mock('@pages/popup/wallet/wallet-main', () => ({
  WalletMain: (): React.ReactElement => <p>Wallet home</p>,
}));
vi.mock('adena-module', async importOriginal => ({
  ...(await importOriginal<object>()),
  AdenaLedgerConnector: { openConnected: mocks.openLedger, fromTransport: (value: unknown): unknown => value },
}));

import { installFakeChrome, removeFakeChrome, TEST_ORIGIN } from '@common/ai/testing/fake-chrome';
import { AiProvider } from '@common/provider/ai/ai-provider';
import { AiModeButton } from '@components/pages/ai/ai-mode-button';
import { Labs } from '@pages/popup/certify/labs';
import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoutePath } from '@types';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ThemeProvider } from 'styled-components';

import { AiChat } from './chat';
import { AiHistory } from './history';
import { WalletHome } from './wallet-home';

const OWNER = `g1${'q'.repeat(38)}`;
const OTHER = `g1${'p'.repeat(38)}`;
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
    json({ unlimited: false, limit: 30, used: 30 - remaining, remaining, resets_at: '2026-12-24T00:00:00Z' });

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
    mocks.chainId = 'onyx-1';
    mocks.portfolio.gnot = null;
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

  it('asks for consent on the first switch, then switches modes and stores the choice', async () => {
    const { container } = renderApp(RoutePath.SettingLabs);
    const toggle = await waitFor(() => {
      const element = container.querySelector('.circle')?.parentElement;
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    fireEvent.click(toggle);
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to AI mode' }));
    expect(await screen.findByText(/also reach OpenAI/)).toBeInTheDocument();
    expect(calls).toEqual([]);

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
      .toEqual(['GET /me/prompt-suggestions', 'GET /me/run-limits']);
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
    expect(calls.some(call => call.includes('/threads'))).toBe(false);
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
    expect(calls.some(call => call.includes('/threads'))).toBe(false);
  });

  it('keeps the deposit card of the wallet when the service has no answer', async () => {
    enable();
    mocks.portfolio.gnot = '0';
    replies['GET /me/prompt-suggestions'] = json({}, 503);
    renderApp();
    await waitFor(() => expect(count('GET /me/prompt-suggestions')).toBe(1));
    expect(await screen.findByText('Deposit GNOT to get started')).toBeInTheDocument();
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
    let withdraw = (): void => undefined;
    vi.stubGlobal('browser', {
      permissions: {
        getAll: async () => ({ data_collection: granted }),
        onRemoved: { addListener: (listener: () => void) => (withdraw = listener), removeListener: vi.fn() },
      },
    });
    renderApp();
    await ask();
    await screen.findByText('smart contract');
    expect([...areas.session.keys()]).toHaveLength(2);
    granted = [];
    await act(async () => withdraw());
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

  it('leaves AI screens when the beta is turned off in another window', async () => {
    enable();
    replies['POST /threads/search'] = json([]);
    renderApp(RoutePath.AiHistory);
    await screen.findByText('No chats yet.');
    await act(() => chrome.storage.local.set({ ADENA_LABS_AI_ENABLED: false, ADENA_AI_MODE: false }));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Switch to AI mode' })).toBeNull();
  });
});
