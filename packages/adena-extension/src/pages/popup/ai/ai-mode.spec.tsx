const mocks = vi.hoisted(() => ({
  account: null as unknown,
  chainId: 'onyx-1',
  sign: vi.fn(),
  signWithLedger: vi.fn(),
  openLedger: vi.fn(),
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
vi.mock('@hooks/use-link', () => ({ default: (): unknown => ({ openScannerLink: vi.fn() }) }));
vi.mock('@hooks/wallet/use-home-lifecycle', () => ({ useHomeLifecycle: vi.fn() }));
vi.mock('@hooks/wallet/use-main-portfolio', () => ({
  useMainPortfolio: (): unknown => ({
    balance: { currentBalances: [], errorNetworkIds: new Set(), loadingTokenKeys: new Set(), mainTokenBalance: null },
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

import { aiActivityId } from '@common/ai/ai-activity';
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
const PROPOSAL_ID = '0123456789abcdef0123456789abcdef';
const accountOf = (type: string, address = OWNER): object =>
  ({ id: `${type}-${address}`, type, address, getAddress: async () => address });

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

  const enable = (aiMode = true): void => {
    areas.local.set('ADENA_LABS_AI_ENABLED', true);
    areas.local.set('ADENA_AI_MODE', aiMode);
  };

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

  it('turns on only after consent, then switches modes and stores the choice', async () => {
    const { container } = renderApp(RoutePath.SettingLabs);
    const toggle = await waitFor(() => {
      const element = container.querySelector('.circle')?.parentElement;
      expect(element).toBeTruthy();
      return element as HTMLElement;
    });
    fireEvent.click(toggle);
    expect(screen.getByText(/also reach OpenAI/)).toBeInTheDocument();
    expect(areas.local.get('ADENA_LABS_AI_ENABLED')).toBeUndefined();

    fireEvent.click(screen.getByText('Agree'));
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to AI mode' }));
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(areas.local.get('ADENA_AI_MODE')).toBe(true);
    expect(calls).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'Switch to wallet mode' }));
    expect(await screen.findByText('Wallet home')).toBeInTheDocument();
    expect(areas.local.get('ADENA_AI_MODE')).toBe(false);
  });

  it('opens in the stored mode without calling the service or signing', async () => {
    enable();
    renderApp();
    expect(await screen.findByRole('textbox')).toBeInTheDocument();
    expect(calls).toEqual([]);
    expect(mocks.sign).not.toHaveBeenCalled();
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
    fireEvent.click(await screen.findByText('Continue your last chat'));
    await waitFor(() => expect(count('GET /threads/t1/runs/run-1/stream')).toBe(1));
    expect(await screen.findByText('smart contract')).toBeInTheDocument();
    expect(count('POST /threads/t1/runs/stream')).toBe(1);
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
    expect(screen.queryByText('Continue your last chat')).toBeNull();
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
    renderApp(RoutePath.AiHistory);
    const button = await screen.findByText('Sign in with Ledger');
    expect(calls).toEqual([]);
    expect(mocks.openLedger).not.toHaveBeenCalled();

    replies['POST /threads/search'] = json([]);
    fireEvent.click(button);
    expect(await screen.findByText('No chats yet.')).toBeInTheDocument();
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

  describe('a proposed transaction', () => {
    const proposal = (expiresAt = Date.now() + 600_000): object => ({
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
      },
    });
    const sendMessage = vi.fn();
    const openChat = async (expiresAt?: number): Promise<void> => {
      enable();
      Object.assign(chrome.runtime, { sendMessage });
      Object.assign(chrome, { windows: { getCurrent: async () => ({ id: 7 }) } });
      replies['GET /threads/t1/state'] = json({ values: { messages: [human, proposal(expiresAt), answer] } });
      renderApp('/ai/chat/t1');
      await screen.findByText('Proposed transaction');
    };
    const requests = (): unknown[] =>
      sendMessage.mock.calls.filter(([{ type }]) => type === 'ADENA_AI_TRANSACTION_REQUEST').map(([message]) => message);

    beforeEach(() => {
      sendMessage.mockReset().mockResolvedValue({ ok: true, status: 'started' });
    });

    it('goes to the wallet only for a click, once', async () => {
      await openChat();
      expect(screen.getByText('1.5 GNOT')).toBeInTheDocument();
      expect(screen.queryByText(/airdrop/)).toBeNull();
      expect(screen.getByText(OTHER)).toBeInTheDocument();
      expect(requests()).toEqual([]);
      const button = screen.getByRole('button', { name: 'Review transaction' });
      fireEvent.click(button);
      fireEvent.click(button);
      await waitFor(() => expect(requests()).toHaveLength(1));
      expect(requests()[0]).toMatchObject({ request: { chainId: 'onyx-1', owner: OWNER }, signer: OWNER, windowId: 7 });
    });

    it('says why the approval did not open', async () => {
      await openChat();
      sendMessage.mockResolvedValue({ ok: false, reason: 'approval_pending' });
      fireEvent.click(screen.getByRole('button', { name: 'Review transaction' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Another approval is open');
    });

    it('cannot be opened after it expired', async () => {
      await openChat(Date.now() - 1000);
      expect(screen.getByText('This proposal has expired.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Review transaction' })).toBeNull();
    });

    it('follows its state and is listed under Activity', async () => {
      await openChat();
      await act(() => chrome.storage.local.set({
        ADENA_AI_ACTIVITY: [{
          id: aiActivityId({ chainId: 'onyx-1', owner: OWNER }, PROPOSAL_ID),
          proposalId: PROPOSAL_ID,
          chainId: 'onyx-1',
          owner: OWNER,
          state: 'confirmed',
          items: [{ kind: 'send', to: OTHER, amount: '1500000ugnot' }],
          expiresAt: 1,
          createdAt: 1,
          updatedAt: 1,
          hash: 'ab',
        }],
      }));
      expect(await screen.findByText('Confirmed')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Review transaction' })).toBeNull();
      cleanup();

      renderApp(RoutePath.AiHistory);
      fireEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
      expect(await screen.findByText('Send 1.5 GNOT')).toBeInTheDocument();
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
});
