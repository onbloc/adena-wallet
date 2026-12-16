import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, AppState, AppStateStatus, Linking } from 'react-native';

import { AI_AGENT_SERVER } from '../../../../src/config/ai';
import { ChatScreen } from '../../../../src/containers/main/chat-screen';
import { AppError, AppErrorCode } from '../../../../src/core/errors';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../../../../src/domain/activity';
import { AiApprovalDraft, AiRunEvent, AiSessionProposal, AiSwapProposal, AiTransferDraft } from '../../../../src/domain/ai';
import { NftCollection } from '../../../../src/domain/nft';
import { REPLACEABLE_NOTICE } from '../../../../src/hooks/use-pending-broadcast';
import { HttpRequest, HttpStatusError } from '../../../../src/infrastructure/http/http-client';
import { ASSISTANT_UNAVAILABLE_MESSAGE } from '../../../../src/services/ai-assistant.service';
import { pendingScope, usePendingBroadcastStore } from '../../../../src/stores/pending-broadcast.store';
import { useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import transferProposal from '../../../fixtures/ai/proposal-transfer-gnot.json';
import { mockChat, renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const BASE = AI_AGENT_SERVER.baseUrl;
const setupAgent = async (messages: () => unknown[], beforeStream?: () => Promise<void>) => {
  let messageId = '';
  const env = createTestContainer({
    aiTransport: async ({ onEvent, headers }) => {
      expect(headers?.Authorization).toBe('Bearer jwt.wallet.token');
      await beforeStream?.();
      onEvent({ event: 'values', id: 'run_event_1', data: JSON.stringify({ messages: [{ type: 'human', id: messageId }, ...messages()] }) });
      onEvent({ event: 'end', id: 'run_event_2', data: '{"status":"success"}' });
    },
  });
  const wallet = await setupWallet(env);

  env.http
    .on(`${BASE}/auth/challenge`, {
      signer: wallet.address,
      chain_id: wallet.network.chainId,
      challenge_id: 'challenge',
      origin: BASE,
      purpose: 'auth/SignIn',
      data: `Sign in to Onbloc AI Service at ${BASE}. Nonce: example`,
    })
    .on(`${BASE}/auth/verify`, { access_token: 'jwt.wallet.token', token_type: 'Bearer', expires_in: 3600 })
    .on(`${BASE}/threads`, { thread_id: 'thread-1' })
    .on(`${BASE}/threads/thread-1/runs`, (init?: HttpRequest) => {
      const body = init?.body as { input: { messages: { id: string }[] } };

      messageId = body.input.messages[0].id;
      return { run_id: 'run-1' };
    });
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    buttons?.find(button => button.text === 'Sign in')?.onPress?.();
  });

  return wallet;
};

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());

  env.gno.state.balances[address] = '10000000ugnot';

  const chat = mockChat(env);

  const token = { ...network.nativeToken, name: 'Gno.land', family: network.family, type: 'native' as const, isNative: true, networkId: network.id };
  const draftFor = async (id: string): Promise<AiTransferDraft> => ({
    kind: 'transfer',
    id,
    account,
    network,
    token,
    amount: '1000000',
    toAddress: RECIPIENT,
    expiresAt: Date.now() + 300_000,
    draft: await env.container.transactionService.createTransferDraft({ account, network, token, toAddress: RECIPIENT, amount: '1000000' }),
  });
  const approvalFor = async (id: string): Promise<AiApprovalDraft> => {
    const foo = { ...token, id: 'gno.land/r/demo/foo.FOO', type: 'grc20' as const, name: 'Foo', symbol: 'FOO', denom: undefined, pkgPath: 'gno.land/r/demo/foo', isNative: false };

    return {
      kind: 'approval',
      id,
      account,
      network,
      token: foo,
      spenderAddress: RECIPIENT,
      spenderName: 'Carol',
      amount: '10000000',
      expiresAt: Date.now() + 300_000,
      draft: await env.container.transactionService.createApproveDraft({ account, network, token: foo, spenderAddress: RECIPIENT, amount: '10000000' }),
    };
  };

  return { env, account, network, address, draftFor, approvalFor, ...chat };
};

describe('ChatScreen', () => {
  beforeEach(resetStores);

  it('offers chain trend questions and shows the ranking read alongside the answer', async () => {
    const { env, run, done } = await setup();
    const prompt = 'Which tokens are most active today?';

    run.mockImplementation(async function* () {
      yield { type: 'tool', id: 'ranking', name: 'list_active_tokens', status: 'done' };
      yield { type: 'text', delta: 'GNS ranks first by transactions over the last 24 hours.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });

    expect(screen.getByText('Show active NFT collections today')).toBeTruthy();
    await fireEvent.press(screen.getByText(prompt));
    await fireEvent.press(screen.getByTestId('chat-send'));
    expect(await screen.findByText('GNS ranks first by transactions over the last 24 hours.')).toBeTruthy();
    expect(screen.getByText('Active tokens')).toBeTruthy();
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ prompt }));
  });

  it('asks for a signature on entry and checks usage again on focus without another signature', async () => {
    const { env } = await setupAgent(() => []);
    const endpoint = `${BASE}/me/run-limits`;
    const response = { unlimited: false, limit: 30, used: 12, remaining: 18, resets_at: '2026-12-16T00:00:00Z' };

    env.http.on(endpoint, (request?: HttpRequest) => {
      expect(request?.headers?.Authorization).toBe('Bearer jwt.wallet.token');

      return response;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Sign in to Chat', expect.stringMatching(/verify you own this wallet address.*No transaction/), expect.any(Array), expect.any(Object)));
    expect(screen.queryByTestId('chat-usage')).toBeNull();
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(await screen.findByText('12 of 30 runs used')).toBeTruthy();
    expect(env.http.calls).not.toContain(`${BASE}/threads`);

    env.http.on(endpoint, { ...response, used: 13, remaining: 17 });
    await act(async () => navigation.emit('focus'));
    expect(await screen.findByText('13 of 30 runs used')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    env.http.on(endpoint, { ...response, used: 14, remaining: 16 });
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(await screen.findByText('14 of 30 runs used')).toBeTruthy();
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  it('does not prompt again on focus after declining the entry signature', async () => {
    const { env } = await setupAgent(() => []);

    jest.mocked(Alert.alert).mockImplementation((_title, _message, buttons) => {
      buttons?.find(button => button.text === 'Cancel')?.onPress?.();
    });

    const { navigation } = await renderScreen(ChatScreen, { env });

    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(await screen.findByRole('button', { name: 'Sign in to see usage' })).toBeTruthy();

    await act(async () => navigation.emit('focus'));

    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(env.http.calls).not.toContain(`${BASE}/auth/verify`);
    expect(env.http.calls).not.toContain(`${BASE}/threads`);
  });

  it('drops a late usage response when switching to a view-only account', async () => {
    const { env, network } = await setupAgent(() => []);
    const endpoint = `${BASE}/me/run-limits`;
    let respond: (value: { unlimited: true }) => void = () => undefined;
    const pending = new Promise<{ unlimited: true }>((resolve) => {
      respond = resolve;
    });

    env.http.on(endpoint, () => pending);
    await renderScreen(ChatScreen, { env });
    await waitFor(() => expect(env.http.calls).toContain(endpoint));

    await act(async () => {
      await env.container.accountService.addWatchAccount(RECIPIENT, network);
      useSessionStore.getState().bumpRevision();
      respond({ unlimited: true });
    });

    expect(screen.queryByTestId('chat-settings')).toBeNull();
    expect(screen.queryByTestId('chat-usage')).toBeNull();
    expect(env.http.calls.filter(url => url === endpoint)).toHaveLength(1);
  });

  it('refreshes usage as soon as a run is accepted, while its reply is still streaming', async () => {
    let release: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { env } = await setupAgent(() => [], () => waiting);
    const endpoint = `${BASE}/me/run-limits`;
    const runUrl = `${BASE}/threads/thread-1/runs`;

    env.http.on(endpoint, () => {
      const used = env.http.calls.includes(runUrl) ? 1 : 0;

      return { unlimited: false, limit: 30, used, remaining: 30 - used, resets_at: '2026-12-16T00:00:00Z' };
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Show my balance');
    await waitFor(() => expect(screen.getByTestId('chat-send')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('chat-send'));

    try {
      await fireEvent.press(screen.getByTestId('chat-settings'));
      expect(await screen.findByText('1 of 30 runs used')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
      expect(screen.getByTestId('chat-stop')).toBeTruthy();
      expect(env.http.calls.lastIndexOf(endpoint)).toBeGreaterThan(env.http.calls.indexOf(runUrl));
    }
    finally {
      await act(async () => release());
    }
  });

  it('retries a failed usage lookup without another sign-in or blocking Chat', async () => {
    const { env } = await setupAgent(() => []);
    const endpoint = `${BASE}/me/run-limits`;

    env.http.on(endpoint, () => {
      throw new HttpStatusError(503);
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(await screen.findByText('Usage unavailable')).toBeTruthy();

    env.http.on(endpoint, { unlimited: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Unlimited daily usage')).toBeTruthy();
    expect(Alert.alert).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Ask a question');
    expect(screen.getByTestId('chat-send')).toBeEnabled();
  });

  it('keeps the unsent question after a 429 without retrying', async () => {
    const { env } = await setupAgent(() => []);
    const url = `${BASE}/threads/thread-1/runs`;
    const endpoint = `${BASE}/me/run-limits`;

    env.http.on(endpoint, { unlimited: false, limit: 30, used: 30, remaining: 0, resets_at: '2026-12-16T00:00:00Z' });
    env.http.on(url, () => {
      throw new HttpStatusError(429, { error: 'rate_limit_exceeded' }, undefined, new Headers({ 'Retry-After': '60' }));
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Show my balance');
    await waitFor(() => expect(screen.getByTestId('chat-send')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('chat-send'));

    expect(await screen.findByText(/Chat run limit reached\. Try again after/)).toBeTruthy();
    await waitFor(() => expect(env.http.calls).toContain(endpoint));
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(await screen.findByText('30 of 30 runs used')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByDisplayValue('Show my balance')).toBeTruthy();
    expect(screen.getByTestId('chat-send')).toBeDisabled();
    expect(env.http.calls.filter(request => request === url)).toHaveLength(1);
  });

  it('sends the swap line the assistant asks for as the user\'s next message, once, and never answers its own line with another', async () => {
    const { env, done, run, ask } = await setup();
    const line = '10 GNOT -> gno.land/r/gnoswap/gns.GNS';
    const other = '5 GNOT -> gno.land/r/gnoswap/gns.GNS';

    run.mockImplementationOnce(async function* () {
      yield { type: 'text', delta: `To confirm, send \`${line}\` as your next message.` };
      yield done;
    });
    run.mockImplementationOnce(async function* () {
      yield { type: 'text', delta: `Not the same trade: send \`${other}\`.` };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'draft');
    await ask('swap 10 GNOT to GNS');

    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1][0]).toMatchObject({ prompt: line });
    expect(await screen.findByText(`Not the same trade: send \`${other}\`.`)).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('does not send a swap line by itself when the reply names none, two, or one inside a sentence', async () => {
    const { env, done, run, ask } = await setup();
    const line = '10 GNOT -> gno.land/r/gnoswap/gns.GNS';

    run.mockImplementationOnce(async function* () {
      yield { type: 'text', delta: `Which token? Or send \`${line}\` or \`GNOT -> 5 gno.land/r/gnoswap/gns.GNS\`.` };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('swap');
    expect(await screen.findByText(/Which token/)).toBeTruthy();

    run.mockImplementationOnce(async function* () {
      yield { type: 'text', delta: `I would send ${line} but it is up to you.` };
      yield done;
    });
    await ask('swap 10 GNOT');
    expect(await screen.findByText(/it is up to you/)).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('opens the review of a swap by itself as soon as the assistant has prepared it', async () => {
    const { env, network, run, done, ask } = await setup();
    const gns = 'gno.land/r/gnoswap/gns.GNS';
    const proposal: AiSwapProposal = {
      id: 'd'.repeat(32),
      expiresAt: Date.now() + 300_000,
      canUnwrap: false,
      input: { key: 'ugnot', symbol: 'GNOT', decimals: 6 },
      output: { key: gns, symbol: 'GNS', decimals: 6 },
      amountIn: '1000000',
      estimatedOut: '4151365',
      minimumOut: '4130609',
    };

    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    run.mockImplementationOnce(async function* () {
      yield { type: 'swap-proposal', proposal };
      yield done;
    });
    jest.spyOn(env.container.aiSwapService, 'openSwap').mockResolvedValue({ id: proposal.id, stage: 'swap', accountId: 'a', networkId: network.id } as never);

    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('1 GNOT -> gno.land/r/gnoswap/gns.GNS');
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('Swap', { chatSwap: expect.objectContaining({ id: proposal.id }) }));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('hands off to Swap and shows the two steps before allowing an exact unwrap review', async () => {
    const { env, account, network, run, done, ask } = await setup();
    const gns = 'gno.land/r/gnoswap/gns.GNS';
    const wugnot = 'gno.land/r/gnoland/wugnot.wugnot';
    const proposal: AiSwapProposal = {
      id: 'c'.repeat(32),
      expiresAt: Date.now() + 300_000,
      canUnwrap: true,
      input: { key: gns, symbol: 'GNS', decimals: 6 },
      output: { key: wugnot, symbol: 'WGNOT', decimals: 6 },
      amountIn: '1000000',
      estimatedOut: '2000000',
      minimumOut: '1990000',
    };
    const { aiSwapService, activityService, swapService, transactionService } = env.container;

    jest.spyOn(swapService, 'getTokens').mockResolvedValue([proposal.input, proposal.output].map(token => ({
      ...token,
      id: token.key,
      type: 'grc20',
      isNative: false,
      networkId: network.id,
      family: network.family,
      name: token.symbol,
      verified: true,
      swapPath: token.key,
      pkgPath: token.key.slice(0, token.key.lastIndexOf('.')),
    })));
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find(button => button.text === 'Unwrap to GNOT')?.onPress?.();
    });
    run.mockImplementationOnce(async function* () {
      yield { type: 'swap-proposal', proposal };
      yield done;
    });

    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('Swap 1 GNS to GNOT');
    await fireEvent.press(await screen.findByText('Review swap'));
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('Swap', { chatSwap: expect.objectContaining({ stage: 'swap', inputTokenId: gns, outputTokenId: wugnot }) }));
    expect(screen.getByText('1. Swap to WGNOT')).toBeTruthy();
    expect(screen.getByText('2. Unwrap to GNOT')).toBeTruthy();

    const status = jest.spyOn(transactionService, 'getTransactionStatus').mockResolvedValue('pending');
    const inspect = jest.spyOn(activityService, 'getSwap').mockResolvedValue(null);

    await act(async () => {
      aiSwapService.recordBroadcast(proposal.id, 'swap', 'a'.repeat(64));
      await aiSwapService.refresh(proposal.id, account.id, network);
    });
    expect(screen.getByText('Awaiting confirmation')).toBeTruthy();
    expect(screen.queryByText('Review unwrap')).toBeNull();

    status.mockResolvedValue('committed');
    inspect.mockResolvedValue({ sent: { denom: gns, value: '1000000' }, received: { denom: wugnot, value: '2112345' } });
    await act(async () => {
      await aiSwapService.refresh(proposal.id, account.id, network);
    });
    await fireEvent.press(await screen.findByText('Review unwrap'));
    expect(navigation.navigate).toHaveBeenLastCalledWith('Swap', { chatSwap: expect.objectContaining({ stage: 'unwrap', outputTokenId: 'ugnot', amountInRaw: '2112345' }) });
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers a question as it streams in, with the lookups it made', async () => {
    const { env, done, start, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'running' };
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'done' };
      yield { type: 'text', delta: 'You hold ' };
      yield { type: 'text', delta: '10 GNOT.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    expect(screen.getByTestId('chat-empty')).toBeTruthy();
    await ask('What is my GNOT balance?');

    expect(await screen.findByText('You hold 10 GNOT.')).toBeTruthy();
    expect(screen.getByText('What is my GNOT balance?')).toBeTruthy();
    expect(screen.getByText('Balance')).toBeTruthy();
    expect(start).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatchObject({ conversationId: 'thread-1', prompt: 'What is my GNOT balance?' });
    expect(screen.getByLabelText('Balance, done')).toBeTruthy();
  });

  it('shows the balance card instead of the assistant repeating its amount', async () => {
    const { env, done, run, address, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'done', drawn: true };
      yield { type: 'balances', account: address, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '10000000', decimals: 6 }] };
      yield { type: 'text', delta: 'You hold 10 GNOT.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('show my balances');

    expect(await screen.findByTestId('chat-assets')).toBeTruthy();
    expect(await screen.findByText('10 GNOT')).toBeTruthy();
    expect(screen.queryByText('You hold 10 GNOT.')).toBeNull();
  });

  it('draws a chain trend ranking as rows instead of the reply\'s text', async () => {
    const { env, done, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'list_active_nft_collections', status: 'done', drawn: true };
      yield { type: 'ranking', ranking: { kind: 'collections', sort: 'active', truncated: false, items: [{ id: 'k', symbol: 'GNFT', name: 'GNOSWAP NFT', holders: 27, totalSupply: '52', activity: { mints: 12, transfers: 37, burns: 0, events: 49 } }] } };
      yield { type: 'text', delta: '| Collection | Events |\n|---|---|\n| GNOSWAP NFT | 49 |\n\nUnlisted collections are not ranked.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('show active NFT collections today');

    expect(await screen.findByTestId('chat-ranking')).toBeTruthy();
    expect(screen.getByText('GNOSWAP NFT')).toBeTruthy();
    expect(screen.getByText('49 events')).toBeTruthy();
    expect(screen.queryByText(/Unlisted collections are not ranked/)).toBeNull();
    expect(screen.queryByText(/\| Collection/)).toBeNull();
  });

  it('says under the balance card what it leaves out, since the reply is not shown beside it', async () => {
    const { env, done, run, address, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'done', drawn: true };
      yield { type: 'balances', account: address, partial: true, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '10000000', decimals: 6, vesting: {} }] };
      yield { type: 'text', delta: 'Part of it may be locked.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('show my balances');

    expect(await screen.findByText('Some balances are not shown.')).toBeTruthy();
    expect(screen.getByText('Part of the GNOT balance may be locked.')).toBeTruthy();
    expect(screen.queryByText('Part of it may be locked.')).toBeNull();
  });

  it('keeps the assistant explanation when the lookup has no rows to show', async () => {
    const { env, done, run, address, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'balances', account: address, assets: [] };
      yield { type: 'text', delta: 'No token balances found.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('show my token balances');

    expect(await screen.findByText('No token balances found.')).toBeTruthy();
    expect(screen.queryByTestId('chat-assets')).toBeNull();
  });

  it('shows the coin and the token transfers of one reply as one list, newest first, without repeating a transaction', async () => {
    const { env, done, run, address, ask } = await setup();
    const transfer = (hash: string, timestamp: string): Activity => ({ hash, type: ActivityType.TRANSFER, title: `Received ${hash}`, status: ActivityStatus.SUCCESS, direction: ActivityDirection.IN, amount: { value: '1', denom: 'ugnot' }, timestamp });

    run.mockImplementationOnce(async function* () {
      yield { type: 'activities', address, activities: [transfer('a', '2026-09-17T15:43:17Z'), transfer('b', '2026-09-17T15:40:00Z')] };
      yield { type: 'activities', address, activities: [transfer('c', '2026-09-17T15:43:44Z'), transfer('a', '2026-09-17T15:43:17Z')] };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('my transfers');

    const rows = within(await screen.findByTestId('chat-activities')).getAllByText(/^Received [abc]$/);

    expect(rows.map(row => row.props.children)).toEqual(['Received c', 'Received a', 'Received b']);
  });

  it('continues in the same server conversation for the next question, and starts a new one after "New chat"', async () => {
    const { env, done, start, run, ask } = await setup();

    start.mockResolvedValueOnce('thread-1').mockResolvedValueOnce('thread-2');
    run.mockImplementation(async function* () {
      yield { type: 'text', delta: 'ok' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('first');
    await waitFor(() => expect(screen.getByTestId('chat-send')).toBeTruthy());
    await ask('second');
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls.map(call => call[0].conversationId)).toEqual(['thread-1', 'thread-1']);

    await fireEvent.press(await screen.findByRole('button', { name: 'New chat' }));
    expect(await screen.findByTestId('chat-empty')).toBeTruthy();
    await ask('third');
    await waitFor(() => expect(run).toHaveBeenCalledTimes(3));
    expect(run.mock.calls[2][0].conversationId).toBe('thread-2');
  });

  it('shows the error under the reply when the assistant is unavailable', async () => {
    const { env, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'error', message: ASSISTANT_UNAVAILABLE_MESSAGE };
    });
    await renderScreen(ChatScreen, { env });
    await ask('hello');

    expect(await screen.findByText(ASSISTANT_UNAVAILABLE_MESSAGE)).toBeTruthy();
  });

  it('shows an error and leaves no conversation behind when the server cannot start one', async () => {
    const { env, start, run, ask } = await setup();

    start.mockRejectedValueOnce(new Error('offline'));
    await renderScreen(ChatScreen, { env });
    await ask('hello');

    expect(await screen.findByText('offline')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-send')).toBeTruthy();
  });

  it('does not request a challenge or create a thread if sign-in is canceled', async () => {
    const { env } = await setupWallet(createTestContainer());

    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find(button => button.text === 'Cancel')?.onPress?.();
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Hello');
    await fireEvent.press(screen.getByTestId('chat-send'));

    expect(await screen.findByText('Assistant sign-in was canceled.')).toBeTruthy();
    expect(env.http.calls.filter(url => url.startsWith(BASE))).toEqual([]);
  });

  it('does not sign in to the previous chain if it changes while approval is open', async () => {
    const { env } = await setupWallet(createTestContainer());
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

    await renderScreen(ChatScreen, { env });
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'Hello');
    await fireEvent.press(screen.getByTestId('chat-send'));
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1));

    await act(async () => {
      env.container.networkService.selectNetwork('onyx-1');
      useSessionStore.getState().bumpRevision();
      alert.mock.calls[0][2]?.find(button => button.text === 'Sign in')?.onPress?.();
    });

    expect(await screen.findByTestId('chat-empty')).toBeTruthy();
    expect(env.http.calls.filter(url => url.startsWith(BASE))).toEqual([]);
  });

  it('stops the running reply on Stop and says so when nothing had arrived', async () => {
    const { env, run, ask } = await setup();

    run.mockImplementationOnce(async function* ({ signal }) {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve()));
      yield { type: 'done', aborted: true };
    });
    await renderScreen(ChatScreen, { env });
    await ask('slow one');
    await fireEvent.press(await screen.findByTestId('chat-stop'));

    expect(await screen.findByText('Response stopped.')).toBeTruthy();
  });

  it('stops the reply once the app is backgrounded, but not for a transient inactive state', async () => {
    const { env, run, ask } = await setup();
    let notify: (state: AppStateStatus) => void = () => undefined;
    let aborted = false;

    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      notify = listener as (state: AppStateStatus) => void;

      return { remove: jest.fn() };
    });
    run.mockImplementationOnce(async function* ({ signal }) {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => {
        aborted = true;
        resolve();
      }));
      yield { type: 'done', aborted: true };
    });
    await renderScreen(ChatScreen, { env });
    await ask('slow one');
    await screen.findByTestId('chat-stop');

    await act(async () => notify('inactive'));
    expect(aborted).toBe(false);
    await act(async () => notify('background'));
    await waitFor(() => expect(aborted).toBe(true));
  });
});

describe('ChatScreen prepared transactions', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('stops only the running reply: drafts from earlier replies stay reviewable', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const first = await draftFor('first');
    const second = await draftFor('second');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft: first };
      yield done;
    });
    run.mockImplementationOnce(async function* ({ signal }) {
      yield { type: 'draft', draft: second };
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve()));
      yield { ...done, aborted: true };
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await screen.findByTestId('chat-draft-review-first');
    await ask('send 1 GNOT again');
    await screen.findByTestId('chat-draft-review-second');
    await fireEvent.press(screen.getByTestId('chat-stop'));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-second')).getByText('Dismissed')).toBeTruthy());
    expect(screen.getByTestId('chat-draft-review-first')).toBeTruthy();
  });

  it('keeps a prepared transfer reviewable through a transient inactive state, and dismisses it once the app is backgrounded', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');
    let notify: (state: AppStateStatus) => void = () => undefined;

    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      notify = listener as (state: AppStateStatus) => void;

      return { remove: jest.fn() };
    });
    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await screen.findByTestId('chat-draft-review-transfer');

    await act(async () => notify('inactive'));
    expect(screen.getByTestId('chat-draft-review-transfer')).toBeTruthy();

    await act(async () => notify('background'));
    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Dismissed')).toBeTruthy());
  });

  it('shows a prepared transfer as a card, signs it from the review only when the user confirms, and marks it Sent', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');

    const card = await screen.findByTestId('chat-draft-transfer');

    expect(within(card).getByText('Send 1 GNOT')).toBeTruthy();
    expect(within(card).getByText(RECIPIENT)).toBeTruthy();
    expect(env.gno.state.broadcasts).toHaveLength(0);

    await fireEvent.press(screen.getByTestId('chat-draft-review-transfer'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Sent')).toBeTruthy());
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(screen.queryByTestId('chat-draft-activity-transfer')).toBeNull();
  });

  it('shows a prepared approval as a card of the token, amount and spender, and signs it from the review', async () => {
    const { env, approvalFor, done, run, ask } = await setup();
    const draft = await approvalFor('approval');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield { type: 'text', delta: '**10 FOO** approval is ready to review.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('approve carol to spend 10 FOO');

    const card = await screen.findByTestId('chat-draft-approval');

    expect(within(card).getByText('Approve 10 FOO')).toBeTruthy();
    expect(within(card).getByText(RECIPIENT)).toBeTruthy();
    expect(within(card).getByText('Carol')).toBeTruthy();
    expect(screen.queryByText('**10 FOO** approval is ready to review.')).toBeNull();

    await fireEvent.press(screen.getByTestId('chat-draft-review-approval'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Approve / }));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-approval')).getByText('Sent')).toBeTruthy());
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('dismisses a draft on request and signs nothing', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await fireEvent.press(await screen.findByTestId('chat-draft-dismiss-transfer'));

    expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Dismissed')).toBeTruthy();
    expect(screen.queryByTestId('chat-draft-review-transfer')).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('does not open a late review or reactivate a dismissed proposal replayed in the next reply', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');
    const release = Promise.withResolvers<void>();
    const estimateFee = env.container.transactionService.estimateFee.bind(env.container.transactionService);
    const estimate = jest.spyOn(env.container.transactionService, 'estimateFee').mockImplementation(async (...args) => {
      await release.promise;
      return estimateFee(...args);
    });

    run.mockImplementation(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await fireEvent.press(await screen.findByTestId('chat-draft-review-transfer'));
    await waitFor(() => expect(estimate).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('chat-draft-dismiss-transfer'));
    await act(async () => release.resolve());
    await ask('show that again');
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    await screen.findByTestId('chat-send');

    expect(screen.queryByRole('button', { name: /^Send / })).toBeNull();
    expect(screen.queryByTestId('chat-draft-review-transfer')).toBeNull();
    expect(screen.getAllByText('Dismissed')).toHaveLength(1);
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('authenticates, opens review for a streamed transfer, and never broadcasts before confirmation', async () => {
    const { env, address } = await setupAgent(() => [{
      type: 'tool',
      name: 'prepare_transfer',
      tool_call_id: 'call_1',
      status: 'success',
      content: JSON.stringify({ status: 'prepared', kind: artifact.kind, proposal_id: artifact.id }),
      artifact,
    }]);
    const artifact = JSON.parse(JSON.stringify(transferProposal).replaceAll(transferProposal.from_address, address)) as typeof transferProposal;
    const sign = jest.spyOn(env.container.keyringSession, 'withKeyPair');

    artifact.expires_at = new Date(Date.now() + 300_000).toISOString();
    env.gno.state.balances[address] = '10000000ugnot';
    await renderScreen(ChatScreen, { env });
    await fireEvent.changeText(screen.getByTestId('chat-input'), `send 0.1 GNOT to ${transferProposal.to}`);
    await fireEvent.press(screen.getByTestId('chat-send'));
    await fireEvent.press(await screen.findByTestId(`chat-draft-review-${transferProposal.id}`));
    const confirm = await screen.findByRole('button', { name: /^Send / });

    expect(screen.getByText('Review send')).toBeTruthy();
    expect(screen.getAllByText(transferProposal.to).some(node => node.props.selectable)).toBe(true);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(env.gno.state.broadcasts).toHaveLength(0);

    await fireEvent.press(confirm);
    await waitFor(() => expect(within(screen.getByTestId(`chat-draft-${transferProposal.id}`)).getByText('Sent')).toBeTruthy());
    expect(env.gno.state.broadcasts).toHaveLength(1);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it('says a proposal has expired when it ran out while the chat waited, and leaves nothing to review', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = { ...(await draftFor('transfer')), expiresAt: Date.now() + 60_000 };

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');
    await screen.findByTestId('chat-draft-review-transfer');

    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000);
    await fireEvent.press(screen.getByTestId('chat-draft-review-transfer'));

    await waitFor(() => expect(useToastStore.getState().toast?.message).toBe('This transaction has expired. Ask the assistant again.'));
    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Dismissed')).toBeTruthy());
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('points an unconfirmed transfer to Activity instead of calling it dismissed', async () => {
    const { env, draftFor, done, run, ask } = await setup();
    const draft = await draftFor('transfer');

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockImplementation(async (_draft, _account, _network, options) => {
      options?.onSigned?.('HASH');
      throw new Error('socket closed');
    });
    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('send 1 GNOT');
    await fireEvent.press(await screen.findByTestId('chat-draft-review-transfer'));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    const card = await screen.findByTestId('chat-draft-transfer');

    await waitFor(() => expect(within(card).getByText('Check Activity')).toBeTruthy());
    expect(within(card).queryByText('Dismissed')).toBeNull();
    await fireEvent.press(screen.getByTestId('chat-draft-activity-transfer'));

    expect(navigation.navigate).toHaveBeenCalledWith('Main', { screen: 'Activity' });
  });
});

describe('ChatScreen transaction review', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const prepare = async () => {
    const wallet = await setup();
    const { env, draftFor, done, run, ask } = wallet;
    const draft = await draftFor('transfer');

    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('send 1 GNOT');

    return { ...wallet, review: async () => fireEvent.press(await screen.findByTestId('chat-draft-review-transfer')) };
  };

  it('shows the storage deposit in the native coin before signing', async () => {
    const { env, review } = await prepare();
    const estimateFee = env.container.transactionService.estimateFee.bind(env.container.transactionService);

    jest.spyOn(env.container.transactionService, 'estimateFee').mockImplementation(async (...args) => ({ ...(await estimateFee(...args)), storageDeposit: '2500000' }));
    await review();

    expect(await screen.findByText('Storage deposit')).toBeTruthy();
    expect(screen.getByText('2.5 GNOT')).toBeTruthy();
  });

  it('keeps the review open with the node’s reason when a signed transaction is rejected', async () => {
    const { env, review } = await prepare();

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockImplementation(async (_draft, _account, _network, options) => {
      options?.onSigned?.('HASH');
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, 'insufficient fee');
    });
    await review();
    await fireEvent.press(await screen.findByRole('button', { name: /^Send / }));

    expect(await screen.findByText('insufficient fee')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Send / })).toBeTruthy();
    expect(within(screen.getByTestId('chat-draft-transfer')).queryByText('Check Activity')).toBeNull();
  });

  it('warns that a send replaces an unconfirmed one, and asks again when that changed while reviewing', async () => {
    const wallet = await prepare();
    const { env, account, network, review } = wallet;
    const scope = pendingScope(account.id, network.chainId);
    const sign = jest.spyOn(env.container.transactionService, 'signAndBroadcast');

    usePendingBroadcastStore.getState().set(scope, { accountId: account.id, network, phase: 'checking', round: 1, replaceable: true, ownerId: 0 });
    await review();

    expect(await screen.findByText(REPLACEABLE_NOTICE)).toBeTruthy();
    await act(async () => usePendingBroadcastStore.getState().set(scope, null));
    await fireEvent.press(screen.getByRole('button', { name: /^Send / }));

    expect(await screen.findByText(/changed while you were reviewing/)).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: /^Send / }));
    await waitFor(() => expect(within(screen.getByTestId('chat-draft-transfer')).getByText('Sent')).toBeTruthy());
  });
});

describe('ChatScreen lookups of several targets', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const OTHER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

  it('keeps every address looked up in one reply and the answer of a tool that drew no card', async () => {
    const { env, done, run, address, ask } = await setup();
    const balance = (account: string, amount: string): AiRunEvent => ({ type: 'balances', account, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount, decimals: 6 }] });

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'done', drawn: true };
      yield balance(address, '10000000');
      yield { type: 'tool', id: 'c2', name: 'get_balance', status: 'done', drawn: true };
      yield balance(OTHER, '2000000');
      yield { type: 'tool', id: 'c3', name: 'get_chain_status', status: 'done', drawn: false };
      yield { type: 'text', delta: 'The chain is at block 42.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('compare balances');

    expect(await screen.findByText('2 GNOT')).toBeTruthy();
    expect(screen.getByText('10 GNOT')).toBeTruthy();
    expect(screen.getAllByTestId('chat-assets')).toHaveLength(2);
    expect(screen.getByText('The chain is at block 42.')).toBeTruthy();
  });

  it('keeps the reply text when several lookups were made, since it may compare or add them up', async () => {
    const { env, done, run, address, ask } = await setup();
    const balance = (account: string, amount: string): AiRunEvent => ({ type: 'balances', account, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount, decimals: 6 }] });

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'done', drawn: true };
      yield balance(address, '10000000');
      yield { type: 'tool', id: 'c2', name: 'get_balance', status: 'done', drawn: true };
      yield balance(OTHER, '2000000');
      yield { type: 'text', delta: 'Your wallet holds 8 GNOT more.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('how much more do I hold');

    expect(await screen.findByText('Your wallet holds 8 GNOT more.')).toBeTruthy();
    expect(screen.getAllByTestId('chat-assets')).toHaveLength(2);
  });

  it('keeps the reply text when a wallet’s coin and token lookups merge into one card', async () => {
    const { env, done, run, address, ask } = await setup();
    const asset = (assetId: string, symbol: string, amount: string): AiRunEvent => ({ type: 'balances', account: address, assets: [{ kind: assetId === 'ugnot' ? 'native' : 'token', assetId, symbol, amount, decimals: 6 }] });

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_balance', status: 'done', drawn: true };
      yield asset('ugnot', 'GNOT', '10000000');
      yield { type: 'tool', id: 'c2', name: 'get_balance', status: 'done', drawn: true };
      yield asset('gno.land/r/demo/foo.FOO', 'FOO', '5000000');
      yield { type: 'text', delta: 'You hold 15 coins in total.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('how many coins do I hold');

    expect(await screen.findByText('You hold 15 coins in total.')).toBeTruthy();
    expect(screen.getAllByTestId('chat-assets')).toHaveLength(1);
  });

  it('opens the detail of the card a transaction row belongs to, not an earlier lookup of the same hash', async () => {
    const { env, done, run, address, ask } = await setup();
    const hash = 'a'.repeat(64);
    const row = (direction: ActivityDirection, title: string): Activity => ({
      hash, type: ActivityType.TRANSFER, title, status: ActivityStatus.SUCCESS, direction, amount: { value: '1', denom: 'ugnot' }, timestamp: '2026-11-26T15:27:41Z',
    });

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'list_transactions', status: 'done', drawn: true };
      yield { type: 'activities', address, activities: [row(ActivityDirection.OUT, 'Sent')] };
      yield { type: 'tool', id: 'c2', name: 'list_transactions', status: 'done', drawn: true };
      yield { type: 'activities', address: OTHER, activities: [row(ActivityDirection.IN, 'Received')] };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show both transaction lists');
    await fireEvent.press(await screen.findByRole('button', { name: /^Received,/ }));

    expect(navigation.navigate).toHaveBeenCalledWith('ActivityDetail', { activity: expect.objectContaining({ hash, direction: ActivityDirection.IN }) });
  });
});

describe('ChatScreen NFT lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const collection: NftCollection = {
    id: 'gno.land/r/gnoswap/gnft.GNFT.0000000',
    packagePath: 'gno.land/r/gnoswap/gnft',
    name: 'Gnoswap NFT',
    symbol: 'GNFT',
    ownedCount: 1,
    supportsTokenUri: true,
    supportsMetadata: true,
  };
  const ref = { collectionId: collection.id, packagePath: collection.packagePath, nftId: '4' };
  const FOREIGN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

  const lookup = async () => {
    const { env, done, run, ask, address } = await setup();

    jest.spyOn(env.container.nftService, 'getCollectionsOf').mockResolvedValue([collection]);
    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue('https://example.test/4.png');
    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_nfts', status: 'done', drawn: true };
      yield { type: 'nfts', address, items: [ref] };
      yield { type: 'text', delta: 'You own one NFT.' };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show my NFTs');
    await screen.findByTestId('chat-nfts');

    return { navigation, env };
  };

  it('draws the NFTs a lookup returned like the NFT tab, with the collection name from the app data', async () => {
    const { env } = await lookup();

    expect(await screen.findByText('Gnoswap NFT')).toBeTruthy();
    expect(screen.getByText('#4')).toBeTruthy();
    expect(screen.queryByText('You own one NFT.')).toBeNull();
    expect(env.container.nftService.getCollectionsOf).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: 'gnoland-1' }));
  });

  it('opens the NFT detail for the account’s own NFT', async () => {
    const { navigation } = await lookup();

    await fireEvent.press(await screen.findByRole('button', { name: 'Gnoswap NFT #4' }));

    expect(navigation.navigate).toHaveBeenCalledWith('NftDetail', {
      collection,
      item: { collectionId: collection.id, packagePath: collection.packagePath, nftId: '4', name: 'Gnoswap NFT', symbol: 'GNFT' },
    });
  });

  it('shows an NFT of another address without opening a detail screen that could send it', async () => {
    const { env } = await setupAgent(() => [
      { type: 'ai', content: '', tool_calls: [{ id: 'call_1', name: 'get_nfts', args: { address: FOREIGN } }] },
      {
        type: 'tool',
        tool_call_id: 'call_1',
        name: 'get_nfts',
        status: 'success',
        content: JSON.stringify({ collections: [{ token_key: collection.id, path: collection.packagePath, nft_ids: [ref.nftId] }], complete: true }),
      },
    ]);

    jest.spyOn(env.container.nftService, 'getCollectionsOf').mockResolvedValue([collection]);
    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue('https://example.test/4.png');
    const { navigation } = await renderScreen(ChatScreen, { env });

    await fireEvent.changeText(screen.getByTestId('chat-input'), `${FOREIGN} 주소가 소유한 NFT 보여줘`);
    await fireEvent.press(screen.getByTestId('chat-send'));
    expect(await screen.findByText('g1jg8m...fvsqf5')).toBeTruthy();

    await fireEvent.press(await screen.findByRole('button', { name: 'Gnoswap NFT #4' }));

    expect(navigation.navigate).not.toHaveBeenCalledWith('NftDetail', expect.anything());
  });
});

describe('ChatScreen transaction lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const received: Activity = {
    hash: 'd70d3d608e8b481259a5baa77df5f16e7aca1c5025a81b59ac8b9c089e0d0a29',
    type: 'TRANSFER',
    typeName: 'Receive',
    title: 'Receive',
    status: 'SUCCESS',
    direction: 'in',
    amount: { value: '399000000', denom: 'ugnot' },
    from: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q',
    to: 'g12dz0vh9gk50wsjc7jvefs7l8fafraalcrvtypr',
    timestamp: '2025-01-02T10:00:00Z',
  };
  const approved: Activity = {
    hash: 'a'.repeat(64),
    type: 'CONTRACT_CALL',
    typeName: 'Contract Interaction',
    title: 'Approve',
    status: 'SUCCESS',
    direction: 'none',
    timestamp: '2025-01-01T10:00:00Z',
  };

  const lookup = async () => {
    const { env, done, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'activities', address: received.to as string, activities: [received, approved] };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show my recent transactions');

    return { navigation };
  };

  it('lists the transactions like the Activity tab: transfers and approvals under their day', async () => {
    await lookup();

    expect(await screen.findByText('Receive')).toBeTruthy();
    expect(screen.getByText('Approve')).toBeTruthy();
    expect(screen.getByText('January 2025')).toBeTruthy();
  });

  it('opens the transaction detail of a tapped row', async () => {
    const { navigation } = await lookup();

    await fireEvent.press(await screen.findByText('Approve'));

    expect(navigation.navigate).toHaveBeenCalledWith('ActivityDetail', { activity: approved });
  });
});

describe('ChatScreen conversations', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('opens an empty conversation each time', async () => {
    const { env, done, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'text', delta: 'You hold 11 GNOT.' };
      yield done;
    });
    const first = await renderScreen(ChatScreen, { env });

    await ask('what do I hold?');
    expect(await screen.findByText('You hold 11 GNOT.')).toBeTruthy();
    await act(async () => first.unmount());

    await renderScreen(ChatScreen, { env });
    expect(await screen.findByTestId('chat-empty')).toBeTruthy();
    expect(screen.queryByText('You hold 11 GNOT.')).toBeNull();
  });

  it('opens the history from the top bar', async () => {
    const { env } = await setup();
    const { navigation } = await renderScreen(ChatScreen, { env });

    await fireEvent.press(await screen.findByRole('button', { name: 'Chat history' }));

    expect(navigation.navigate).toHaveBeenCalledWith('ChatHistory');
  });
});

describe('ChatScreen transaction detail lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const HASH = 'a'.repeat(64);
  const sent: Activity = {
    hash: HASH,
    type: 'TRANSFER',
    typeName: 'Sent',
    title: 'Sent',
    status: 'SUCCESS',
    direction: 'out',
    amount: { value: '15000000', denom: 'ugnot' },
    from: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q',
    to: 'g1nf5f04rk9t56pzdwve6rhe5gvneq6gvk2vc2pz',
    networkFee: { value: '1030', denom: 'ugnot' },
    height: 1840188,
    timestamp: '2026-11-26T15:27:41Z',
  };

  const lookup = async (activity: Activity = sent) => {
    jest.spyOn(Clipboard, 'setString').mockImplementation(() => undefined);
    const { env, done, run, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'tool', id: 'c1', name: 'get_transaction', status: 'done', drawn: true };
      yield { type: 'transaction', activity };
      yield { type: 'text', delta: 'This transaction is recorded on-chain.' };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask(`${HASH} 트랜잭션 정보 알려줘`);
  };

  it('shows the transaction in the chat as the Activity detail does, without a tap', async () => {
    await lookup();

    expect(await screen.findByText('15 GNOT')).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.queryByText('This transaction is recorded on-chain.')).toBeNull();
    expect(screen.getByText(/November 2[67], 2026/)).toBeTruthy();
    // The main rows lead with the counterparty; the sender waits behind "Show more".
    expect(screen.getByText('To')).toBeTruthy();
    expect(screen.getByText('g1nf5f...2vc2pz')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.queryByText('Block')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('Block')).toBeTruthy();
    expect(screen.getByText('1840188')).toBeTruthy();
    expect(screen.getByText('From')).toBeTruthy();
  });

  it('marks a failed transaction', async () => {
    await lookup({ ...sent, status: 'FAIL' });

    expect(await screen.findByText('Failed')).toBeTruthy();
  });

  it('shows no title for a call, since the indexer does not say which function it called', async () => {
    const call: Activity = { hash: HASH, type: 'CONTRACT_CALL', typeName: 'Contract Interaction', title: 'Contract Interaction', status: 'SUCCESS', direction: 'none', height: 1616018, timestamp: '2026-12-04T09:06:00Z' };

    await lookup(call);

    expect(await screen.findByText('Transaction details')).toBeTruthy();
    expect(screen.queryByText('Contract Interaction')).toBeNull();

    // Only the Type row, behind "Show more", names it.
    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getAllByText('Contract Interaction')).toHaveLength(1);
    expect(screen.getByText('1616018')).toBeTruthy();
  });

  it('copies a full address from its shortened row', async () => {
    await lookup();

    await fireEvent.press(await screen.findByRole('button', { name: 'Copy to address' }));

    expect(Clipboard.setString).toHaveBeenCalledWith(sent.to);
  });

  it('opens the transaction on its explorer, and says so when it cannot', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no handler'));

    await lookup();
    await fireEvent.press(await screen.findByRole('button', { name: 'View on Gnoscan' }));

    expect(open).toHaveBeenCalledWith(expect.stringContaining(`txhash=${HASH}`));
    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: 'Couldn’t open Gnoscan' }));
  });
});

describe('ChatScreen balance lookups', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  const FOREIGN = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
  const assets = [
    { kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '11000000', decimals: 6 },
    // Not in the wallet's token list: drawn from the lookup's own symbol and decimals.
    { kind: 'token', assetId: 'gno.land/r/gnoswap/gns', symbol: 'GNS', amount: '2500000', decimals: 6 },
  ] as const;

  const lookup = async (owner: 'own' | 'foreign') => {
    const { env, done, run, ask, address } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'balances', account: owner === 'own' ? address : FOREIGN, assets: [...assets] };
      yield done;
    });
    const { navigation } = await renderScreen(ChatScreen, { env });

    await ask('show all my balances');
    await screen.findByTestId('chat-assets');

    return { navigation };
  };

  it('draws the balances like the home token list, from the wallet’s token data where it has it', async () => {
    await lookup('own');

    expect(await screen.findByText('11 GNOT')).toBeTruthy();
    expect(screen.getByText('2.5 GNS')).toBeTruthy();
  });

  it('opens the token page of one of the wallet’s own tokens', async () => {
    const { navigation } = await lookup('own');

    await fireEvent.press(await screen.findByText('11 GNOT'));

    expect(navigation.navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: 'ugnot' });
  });

  it('shows a looked-up address’s balances without a token page of its own to open', async () => {
    const { navigation } = await lookup('foreign');

    await fireEvent.press(await screen.findByText('11 GNOT'));

    expect(navigation.navigate).not.toHaveBeenCalledWith('TokenDetails', expect.anything());
  });
});

describe('ChatScreen session accounts and realm calls', () => {
  const realm = 'gno.land/r/demo/records';
  const hash = 'c'.repeat(64);

  const setupOnyx = async () => {
    const wallet = await setup();
    const { env, address } = wallet;
    const network = env.container.networkService.selectNetwork('onyx-1');
    const service = env.container.aiSessionService;
    const expiresAt = Date.now() + 300_000;
    const base = { chainId: network.chainId, masterAddress: address, expiresAt };

    jest.spyOn(service, 'refresh').mockResolvedValue(undefined);
    jest.spyOn(service, 'activeSession').mockReturnValue(undefined);
    const checkResult = jest.spyOn(service, 'checkResult').mockResolvedValue(undefined);
    const report = jest.spyOn(env.container.aiAssistantService, 'reportSessionReview').mockResolvedValue(undefined);
    const proposedSession: AiSessionProposal = {
      ...base, id: 'issue', kind: 'session_create', realms: [realm, `${realm}/archive`], spendLimit: '100000', lifetimeSeconds: 900,
    };
    const proposedCall: AiSessionProposal = {
      ...base,
      id: 'call',
      kind: 'session_call',
      realm,
      func: 'Save',
      args: [{ name: 'message', type: 'string', value: '  hi, "wallet"  ' }, { name: 'count', type: 'int64', value: '9007199254740993' }],
    };
    const localSession = {
      accountId: wallet.account.id,
      masterAddress: address,
      address: RECIPIENT,
      publicKey: '',
      expiresAt: Math.floor(expiresAt / 1000),
      allowPaths: [`vm/exec:${realm}`],
      spendLimit: '100000ugnot',
      state: 'active' as const,
    };

    return { ...wallet, network, service, checkResult, report, proposedSession, proposedCall, localSession };
  };

  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('defaults to wallet signing without requiring the user to select it', async () => {
    const { env, run, done, network, address, ask } = await setup();
    const proposal: AiSessionProposal = {
      id: 'realm',
      kind: 'realm_call',
      realm,
      func: 'ReadRecord',
      args: [],
      expiresAt: Date.now() + 300_000,
      chainId: network.chainId,
      masterAddress: address,
    };

    run.mockImplementation(async function* () {
      yield { type: 'session-proposal', proposal };
      yield done;
    });
    await renderScreen(ChatScreen, { env });

    await ask('Call the realm');
    expect(await screen.findByTestId('chat-session-proposal-realm')).toBeTruthy();
    expect(run.mock.calls[0][0]).toMatchObject({ realmCallExecution: 'wallet' });

    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(screen.queryByRole('radio', { name: 'Session' })).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Wallet', checked: true }));
    expect(screen.getByRole('radio', { name: 'Wallet', checked: true })).toBeTruthy();
  });

  it('reviews session issuance once and reports confirmation only when it is known', async () => {
    const { env, run, done, ask, proposedSession, service, checkResult, report } = await setupOnyx();
    const execute = jest.fn(async (assertCurrent: () => void) => {
      assertCurrent();
      return { hash, confirmed: false };
    });
    const prepare = jest.spyOn(service, 'prepare').mockResolvedValue({ fee: '150000ugnot', storageDeposit: '10000', execute });

    run.mockImplementationOnce(async function* () {
      yield { type: 'session-proposal', proposal: proposedSession };
      yield { type: 'session-proposal', proposal: proposedSession };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('Create a session');
    await fireEvent.press(await screen.findByTestId('chat-session-review-issue'));

    const review = within(await screen.findByTestId('chat-session-review-details'));

    expect(review.getByText(realm)).toBeTruthy();
    expect(review.getByText(`${realm}/archive`)).toBeTruthy();
    expect(review.getByText('100000 ugnot')).toBeTruthy();
    expect(review.getByText('15 min')).toBeTruthy();
    expect(review.getByText(new Date(proposedSession.expiresAt).toISOString())).toBeTruthy();
    expect(await review.findByText('150000ugnot')).toBeTruthy();
    expect(review.getByText('10000 ugnot')).toBeTruthy();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('chat-session-confirm'));
    expect(await screen.findByText('Submitted — not yet confirmed')).toBeTruthy();
    expect(report).not.toHaveBeenCalled();

    checkResult.mockResolvedValueOnce({ hash, confirmed: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Check confirmation' }));
    expect(await screen.findByText('Confirmed')).toBeTruthy();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: 'thread-1', proposalId: 'issue', result: { status: 'confirmed', tx_hash: hash },
    }));
  });

  it('shows exact raw session arguments and warnings, and never retries with the master wallet', async () => {
    const { env, run, done, ask, proposedCall, service, report } = await setupOnyx();
    const prepare = jest.spyOn(service, 'prepare').mockRejectedValue(new AppError(AppErrorCode.TRANSACTION_FAILED, 'Simulation failed before signing'));

    run.mockImplementationOnce(async function* () {
      yield { type: 'session-proposal', proposal: { ...proposedCall, kind: 'realm_call', id: 'wrong-signer' } };
      yield { type: 'session-proposal', proposal: proposedCall };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(screen.getByRole('radio', { name: 'Wallet', checked: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'Session' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(screen.getByRole('radio', { name: 'Session', checked: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await ask('Call with my session');

    expect(await screen.findByTestId('chat-session-proposal-call')).toBeTruthy();
    expect(screen.queryByTestId('chat-session-proposal-wrong-signer')).toBeNull();
    expect(run.mock.calls[0][0]).toMatchObject({ realmCallExecution: 'session' });

    await fireEvent.press(screen.getByTestId('chat-session-review-call'));
    const review = within(await screen.findByTestId('chat-session-review-details'));

    expect(review.getByText('Save')).toBeTruthy();
    expect(review.getByText('message (string)')).toBeTruthy();
    expect(review.getByText('"  hi, \\"wallet\\"  "', { normalizer: text => text })).toBeTruthy();
    expect(review.getByText('9007199254740993')).toBeTruthy();
    expect(review.getByText('Unreviewed realm code')).toBeTruthy();
    expect(review.getByText('Raw integer values')).toBeTruthy();
    expect(await review.findByText('Simulation failed before signing')).toBeTruthy();
    expect(screen.getByTestId('chat-session-confirm')).toBeDisabled();
    expect(prepare).toHaveBeenCalledWith(proposedCall, expect.anything(), expect.objectContaining({ chainId: 'onyx-1' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByTestId('chat-session-reject-call'));
    expect(await screen.findByText('Rejected')).toBeTruthy();
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'thread-1', proposalId: 'call', result: { status: 'rejected' } }));
  });

  it('blocks a previously approved call from signing after the network changes', async () => {
    const { env, run, done, ask, proposedCall, service, report, localSession } = await setupOnyx();

    jest.mocked(service.activeSession).mockReturnValue(localSession);

    const signed = jest.fn();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const execute = jest.fn(async (assertCurrent: () => void) => {
      await gate;
      assertCurrent();
      signed();
      return { hash, confirmed: true };
    });

    jest.spyOn(service, 'prepare').mockResolvedValue({ fee: '150000ugnot', remaining: '500000', execute });

    run.mockImplementationOnce(async function* () {
      yield { type: 'session-proposal', proposal: proposedCall };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await fireEvent.press(screen.getByTestId('chat-settings'));
    await fireEvent.press(screen.getByRole('radio', { name: 'Session' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await ask('Call with my session');
    await fireEvent.press(await screen.findByTestId('chat-session-review-call'));
    expect(await screen.findByText('500000 ugnot')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('chat-session-confirm'));
    expect(execute).toHaveBeenCalledTimes(1);
    await act(async () => {
      env.container.networkService.selectNetwork('gnoland-1');
      useSessionStore.getState().bumpRevision();
      release?.();
    });

    expect(screen.queryByTestId('chat-session-proposal-call')).toBeNull();
    expect(signed).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('only revokes an active session from the explicit revoke confirmation', async () => {
    const { env, service, localSession, account, network } = await setupOnyx();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const active = jest.mocked(service.activeSession);
    const revoke = jest.spyOn(service, 'revoke').mockImplementation(async (_account, _network, assertCurrent) => {
      assertCurrent();
      active.mockReturnValue(undefined);

      return { hash, confirmed: true };
    });

    active.mockReturnValue(localSession);
    await renderScreen(ChatScreen, { env });
    expect(screen.queryByTestId('chat-session-status')).toBeNull();
    await fireEvent.press(screen.getByTestId('chat-settings'));
    expect(screen.getByText('Session lifetime spend limit')).toBeTruthy();
    expect(screen.getByText('100000ugnot')).toBeTruthy();
    const revokeButton = screen.getByRole('button', { name: 'Revoke session' });

    expect(revoke).not.toHaveBeenCalled();

    await fireEvent.press(revokeButton);
    expect(revoke).not.toHaveBeenCalled();
    await act(async () => {
      alert.mock.calls[0][2]?.find(button => button.text === 'Revoke')?.onPress?.();
    });

    expect(revoke).toHaveBeenCalledWith(account, network, expect.any(Function));
    expect(screen.queryByTestId('chat-session-status')).toBeNull();
  });
});
