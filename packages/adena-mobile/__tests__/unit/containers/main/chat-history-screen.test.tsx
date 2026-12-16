import { act, fireEvent, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { AI_AGENT_SERVER } from '../../../../src/config/ai';
import { ChatHistoryDetailScreen } from '../../../../src/containers/main/chat-history-detail-screen';
import { ChatHistoryScreen } from '../../../../src/containers/main/chat-history-screen';
import { HttpRequest, HttpStatusError } from '../../../../src/infrastructure/http/http-client';
import { AI_SWAP_KEY_PREFIX } from '../../../../src/migration/storage-keys';
import { writeJson } from '../../../../src/storage/key-value-store';
import { useSessionStore } from '../../../../src/stores/session.store';
import { renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';

const BASE = AI_AGENT_SERVER.baseUrl;
const SEARCH = `${BASE}/threads/search`;
const STARTED_AT = '2026-12-04T09:06:00Z';
const MAINNET_TOKEN = 'jwt.gnoland-1.token';
const OTHER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const HASH = 'a'.repeat(64);
const thread = (id: string) => ({ thread_id: id, created_at: STARTED_AT });
const question = (content: string) => ({ type: 'human', content });
const reply = (content: string) => ({ type: 'ai', content });
const state = (...messages: unknown[]) => ({ values: { messages } });
const params = { conversationId: 'from-another-device', startedAt: STARTED_AT };

const setup = async () => {
  const wallet = await setupWallet();
  const { env, address } = wallet;

  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find(button => button.text === 'Sign in')?.onPress?.();
  });
  env.http.on(`${BASE}/auth/challenge`, (init?: HttpRequest) => {
    const { signer, chain_id } = init?.body as { signer: string; chain_id: string };

    const current = env.container.accountService.getCurrentAccount();
    const network = env.container.networkService.getCurrentNetwork();

    expect(signer).toBe(current && env.container.accountService.getAddress(current, network));
    const challenge_id = signer === address ? chain_id : 'other-wallet';

    return { signer, chain_id, challenge_id, origin: BASE, purpose: 'auth/SignIn', data: `Sign in to Onbloc AI Service at ${BASE}. Nonce: test` };
  }).on(`${BASE}/auth/verify`, (init?: HttpRequest) => {
    const { challenge_id } = init?.body as { challenge_id: string };

    return { access_token: `jwt.${challenge_id}.token`, token_type: 'Bearer', expires_in: 3600 };
  });

  return wallet;
};

beforeEach(resetStores);
afterEach(() => jest.restoreAllMocks());

describe('ChatHistoryScreen', () => {
  it('opens the server thread from a fresh device and hides threads without a question', async () => {
    const { env } = await setup();

    env.http.on(SEARCH, (init?: HttpRequest) => {
      expect(init).toMatchObject({ method: 'POST', body: { sort_by: 'created_at', sort_order: 'desc' }, headers: { Authorization: `Bearer ${MAINNET_TOKEN}` } });
      return [thread('empty'), thread(params.conversationId)];
    }).on(`${BASE}/threads/empty/state`, { values: {} })
      .on(`${BASE}/threads/${params.conversationId}/state`, state(question('First question'), reply('Answer'), question('Follow-up')));

    const { navigation } = await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText(/2 questions/)).toBeTruthy();
    expect(screen.queryByTestId('chat-history-empty')).toBeNull();
    await fireEvent.press(screen.getByText('First question'));
    expect(navigation.navigate).toHaveBeenCalledWith('ChatHistoryDetail', params);
  });

  it('keeps paginating when the first server page includes empty threads', async () => {
    const { env } = await setup();
    const first = Array.from({ length: 10 }, (_, index) => thread(`thread-${index}`));

    env.http.on(SEARCH, (init?: HttpRequest) => {
      const { offset } = init?.body as { offset: number };

      return offset === 0 ? first : offset === first.length ? [thread('older')] : [];
    }).on(`${BASE}/threads/older/state`, state(question('Older question')));

    for (const item of first) {
      env.http.on(`${BASE}/threads/${item.thread_id}/state`, { values: {} });
    }

    await renderScreen(ChatHistoryScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Older question')).toBeTruthy();
  });

  it('does not reuse the previous chain’s history or bearer token', async () => {
    const { env } = await setup();

    env.http.on(SEARCH, (init?: HttpRequest) => {
      if (init?.headers?.Authorization === `Bearer ${MAINNET_TOKEN}`) {
        return [thread('main')];
      }

      expect(init?.headers?.Authorization).toBe('Bearer jwt.onyx-1.token');
      return [];
    }).on(`${BASE}/threads/main/state`, state(question('Mainnet question')));
    await renderScreen(ChatHistoryScreen, { env });
    expect(await screen.findByText('Mainnet question')).toBeTruthy();

    await act(async () => {
      env.container.networkService.selectNetwork('onyx-1');
      useSessionStore.getState().bumpRevision();
    });

    expect(await screen.findByText('No earlier conversations')).toBeTruthy();
    expect(screen.queryByText('Mainnet question')).toBeNull();
    expect(env.http.calls.filter(url => url === `${BASE}/auth/challenge`)).toHaveLength(2);
  });

  it('does not reuse history for a different address on the same chain', async () => {
    const { env, account } = await setup();
    const accounts = env.container.accountService;

    env.http.on(SEARCH, (init?: HttpRequest) => {
      if (init?.headers?.Authorization === `Bearer ${MAINNET_TOKEN}`) {
        return [thread('main')];
      }

      expect(init?.headers?.Authorization).toBe('Bearer jwt.other-wallet.token');
      return [thread('other')];
    }).on(`${BASE}/threads/main/state`, state(question('First wallet’s question')))
      .on(`${BASE}/threads/other/state`, state(question('Second wallet’s question')));

    await renderScreen(ChatHistoryScreen, { env });
    expect(await screen.findByText('First wallet’s question')).toBeTruthy();

    await act(async () => {
      const next = await accounts.createAccount(account.keyringId, account.keyringType);

      accounts.selectAccount(next.id);
      useSessionStore.getState().bumpRevision();
    });

    expect(await screen.findByText('Second wallet’s question')).toBeTruthy();
    expect(screen.queryByText('First wallet’s question')).toBeNull();
  });

  it('refreshes a rejected token once for concurrent thread reads', async () => {
    const { env } = await setup();
    let logins = 0;

    env.http.on(`${BASE}/auth/verify`, () => ({ access_token: `jwt.test-${++logins}.token`, token_type: 'Bearer', expires_in: 3600 }))
      .on(SEARCH, [thread('first'), thread('second')]);

    for (const id of ['first', 'second']) {
      env.http.on(`${BASE}/threads/${id}/state`, (init?: HttpRequest) => {
        if (init?.headers?.Authorization !== 'Bearer jwt.test-2.token') {
          throw new HttpStatusError(401);
        }

        return state(question(`${id} question`));
      });
    }

    await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText('first question')).toBeTruthy();
    expect(screen.getByText('second question')).toBeTruthy();
    expect(logins).toBe(2);
  });

  it('does not request server history from a view-only wallet', async () => {
    const { env, network } = await setup();

    await env.container.accountService.addWatchAccount(OTHER, network);
    useSessionStore.getState().bumpRevision();
    await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText('History unavailable')).toBeTruthy();
    expect(env.http.calls.filter(url => url.startsWith(BASE))).toEqual([]);
  });

  it('lists the conversations that loaded when one cannot be read, and opens the failed one to retry', async () => {
    const { env } = await setup();

    env.http.on(SEARCH, [thread('broken'), thread('fine')])
      .on(`${BASE}/threads/broken/state`, () => {
        throw new HttpStatusError(503);
      })
      .on(`${BASE}/threads/fine/state`, state(question('Readable question')));

    const { navigation } = await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText('Readable question')).toBeTruthy();
    await fireEvent.press(screen.getByText('Conversation'));
    expect(screen.getByText(/Couldn’t load preview/)).toBeTruthy();
    expect(navigation.navigate).toHaveBeenCalledWith('ChatHistoryDetail', { conversationId: 'broken', startedAt: STARTED_AT });
  });

  it('shows a retry on server failure, not an empty history', async () => {
    const { env } = await setup();

    env.http.on(SEARCH, () => {
      throw new HttpStatusError(503);
    });
    await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText('Couldn’t load history')).toBeTruthy();
    expect(screen.queryByText('No earlier conversations')).toBeNull();
    env.http.on(SEARCH, []);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No earlier conversations')).toBeTruthy();
  });
});

describe('ChatHistoryDetailScreen', () => {
  it('restores text and lookup cards but never offers a historical draft for signing', async () => {
    const { env, address } = await setup();

    env.http.on(`${BASE}/threads/${params.conversationId}/state`, (init?: HttpRequest) => {
      expect(init?.headers?.Authorization).toBe(`Bearer ${MAINNET_TOKEN}`);
      return state(
        question('Tell me something'),
        { type: 'ai', content: [{ type: 'text', text: 'Reply from the other device.' }] },
        question('Show my transactions'),
        { type: 'ai', tool_calls: [{ id: 'lookup', name: 'list_transactions', args: { address } }] },
        { type: 'tool', tool_call_id: 'lookup', name: 'list_transactions', content: JSON.stringify({ items: [{ hash: HASH, height: 198, timestamp: '2025-01-02T10:00:00Z', success: true, amount_in: { value: '399000000', denom: 'ugnot' }, calls: [] }] }) },
        question('Prepare a transfer'),
        { type: 'ai', tool_calls: [{ id: 'transfer', name: 'prepare_transfer' }] },
        { type: 'tool', tool_call_id: 'transfer', name: 'prepare_transfer', content: '{}', artifact: { proposal_id: 'transfer' } },
        reply('Transfer prepared.'),
      );
    });
    const { navigation } = await renderScreen(ChatHistoryDetailScreen, { env, params });

    expect(await screen.findByText('Reply from the other device.')).toBeTruthy();
    expect(screen.getByLabelText('Transactions, done')).toBeTruthy();
    expect(screen.getByText('January 2025')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: /^Received,/ }));
    expect(navigation.navigate).toHaveBeenCalledWith('ActivityDetail', { activity: expect.objectContaining({ hash: HASH, direction: 'in' }) });
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
    expect(screen.queryByTestId('chat-input')).toBeNull();
  });

  it('keeps the lookup target of each turn separate from the signed-in address', async () => {
    const { env } = await setup();
    const balance = (id: string, amount: string) => ({ type: 'tool', tool_call_id: id, name: 'get_balance', content: JSON.stringify({ assets: [{ asset_id: 'ugnot', symbol: 'GNOT', amount, decimals: 6 }] }) });

    env.http.on(`${BASE}/threads/${params.conversationId}/state`, state(
      question(`Show balance for ${OTHER}`),
      { type: 'ai', tool_calls: [{ id: 'first', name: 'get_balance', args: { address: OTHER } }] },
      balance('first', '2000000'),
      question(`Show ${OTHER} again`),
      { type: 'ai', tool_calls: [{ id: 'second', name: 'get_balance', args: {} }] },
      balance('second', '3000000'),
      reply('No balance for that address.'),
    ));
    await renderScreen(ChatHistoryDetailScreen, { env, params });

    expect(await screen.findByText('2 GNOT')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.getByText('No balance for that address.')).toBeTruthy();
    expect(screen.queryByText('3 GNOT')).toBeNull();
  });

  it('shows a historical transaction detail in place', async () => {
    const { env, address } = await setup();

    env.http.on(`${BASE}/threads/${params.conversationId}/state`, state(
      question('Show this transaction'),
      { type: 'ai', tool_calls: [{ id: 'tx', name: 'get_transaction' }] },
      {
        type: 'tool',
        tool_call_id: 'tx',
        name: 'get_transaction',
        content: JSON.stringify({
          hash: HASH,
          height: 1840188,
          timestamp: '2025-01-02T10:00:00Z',
          success: true,
          types: ['transfer'],
          net_transfers: [{ address, direction: 'sent', asset_type: 'native', amount: { value: '15000000', denom: 'ugnot' } }],
        }),
      },
    ));
    await renderScreen(ChatHistoryDetailScreen, { env, params });

    expect(await screen.findByText('15 GNOT')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('1840188')).toBeTruthy();
  });

  it('resumes only the locally confirmed swap with the exact received amount', async () => {
    const { env, account, network } = await setup();
    const id = 'c'.repeat(32);
    const otherId = 'd'.repeat(32);
    const wugnot = 'gno.land/r/gnoland/wugnot.wugnot';

    writeJson(env.keyValueStore, `${AI_SWAP_KEY_PREFIX}${id}`, {
      accountId: account.id,
      networkId: network.id,
      chainId: network.chainId,
      proposal: {
        id,
        expiresAt: 1,
        canUnwrap: true,
        input: { key: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', decimals: 6 },
        output: { key: wugnot, symbol: 'WGNOT', decimals: 6 },
        amountIn: '1000000',
        estimatedOut: '2000000',
        minimumOut: '1990000',
      },
      unwrap: true,
      swap: { status: 'committed', hash: HASH },
      received: '2112345',
    });
    env.http.on(`${BASE}/threads/${params.conversationId}/state`, state(
      question('Swap on another device'),
      { type: 'tool', tool_call_id: 'other', name: 'prepare_swap', content: JSON.stringify({ status: 'prepared', kind: 'swap', proposal_id: otherId }) },
      question('Swap on this device'),
      { type: 'tool', tool_call_id: 'local', name: 'prepare_swap', content: JSON.stringify({ status: 'prepared', kind: 'swap', proposal_id: id }) },
    ));

    const { navigation } = await renderScreen(ChatHistoryDetailScreen, { env, params });

    await fireEvent.press(await screen.findByText('Review unwrap'));
    expect(navigation.navigate).toHaveBeenCalledWith('Swap', { chatSwap: expect.objectContaining({ id, stage: 'unwrap', amountInRaw: '2112345' }) });
    expect(screen.queryByText('Review swap')).toBeNull();
  });

  it('draws each address looked up in one reply as its own card', async () => {
    const { env } = await setup();
    const balance = (id: string, amount: string) => ({ type: 'tool', tool_call_id: id, name: 'get_balance', content: JSON.stringify({ assets: [{ asset_id: 'ugnot', symbol: 'GNOT', amount, decimals: 6 }] }) });

    env.http.on(`${BASE}/threads/${params.conversationId}/state`, state(
      question('Compare these balances'),
      { type: 'ai', tool_calls: [{ id: 'first', name: 'get_balance', args: { address: OTHER } }] },
      balance('first', '2000000'),
      { type: 'ai', tool_calls: [{ id: 'second', name: 'get_balance', args: {} }] },
      balance('second', '3000000'),
    ));
    await renderScreen(ChatHistoryDetailScreen, { env, params });

    expect(await screen.findByText('2 GNOT')).toBeTruthy();
    expect(screen.getByText('3 GNOT')).toBeTruthy();
    expect(screen.getAllByTestId('chat-assets')).toHaveLength(2);
  });

  it('does not render a transcript for a deleted or differently scoped thread', async () => {
    const { env } = await setup();

    await renderScreen(ChatHistoryDetailScreen, { env, params });

    expect(await screen.findByText('Conversation unavailable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
