import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { AI_AGENT_SERVER } from '../../../../src/config/ai';
import { ChatHistoryDetailScreen } from '../../../../src/containers/main/chat-history-detail-screen';
import { ChatScreen } from '../../../../src/containers/main/chat-screen';
import { AiActionDraft, AiRunEvent } from '../../../../src/domain/ai';
import { AiLimitOrder, AiPosition } from '../../../../src/domain/ai-lookups';
import { Network } from '../../../../src/domain/network';
import { SwapToken } from '../../../../src/domain/swap';
import { HttpRequest } from '../../../../src/infrastructure/http/http-client';
import { GnoMessageType } from '../../../../src/repositories/chain/gno/gno-messages';
import { mockChat, renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const BASE = AI_AGENT_SERVER.baseUrl;
const WUGNOT = 'gno.land/r/gnoland/wugnot';
const GNS = 'gno.land/r/gnoswap/gns';
const LIMIT = 'gno.land/r/gnoswap/order/limit';
const POOL = `${WUGNOT}:${GNS}:3000`;

const limitOrder: AiLimitOrder = {
  kind: 'limit',
  orderId: '12',
  packagePath: LIMIT,
  status: 'PARTIALLY_FILLED',
  tokenIn: WUGNOT,
  tokenOut: GNS,
  makingAmount: '10000000',
  takingAmount: '20000000',
  filledInput: '2000000',
  remainingInput: '8000000',
  userOutput: '3900000',
};

const position: AiPosition = {
  id: '7',
  poolPath: POOL,
  tokenA: WUGNOT,
  tokenB: GNS,
  fee: 3000,
  balanceA: '5000000',
  balanceB: '9000000',
  usdValue: '41.25',
  unclaimedFeeA: '1200000',
  unclaimedFeeB: '0',
  apr: '12.3456',
  tickLower: -600,
  tickUpper: 1200,
  closed: false,
  staked: false,
};

const swapToken = (network: Network, path: string, symbol: string): SwapToken => ({
  id: `${path}.${symbol}`,
  networkId: network.id,
  family: network.family,
  type: 'grc20',
  name: symbol,
  symbol,
  decimals: 6,
  pkgPath: path,
  isNative: false,
  swapPath: path,
  verified: true,
});

const setup = async (swapTokens: [string, string][] = [[WUGNOT, 'WGNOT'], [GNS, 'GNS']]) => {
  const { env, network, address } = await setupWallet(createTestContainer());
  const { swapService } = env.container;

  jest.spyOn(swapService, 'isSupported').mockReturnValue(true);
  jest.spyOn(swapService, 'getTokens').mockResolvedValue(swapTokens.map(([path, symbol]) => swapToken(network, path, symbol)));

  return { env, address, ...mockChat(env) };
};

const reply = (...events: AiRunEvent[]) => async function* (): AsyncGenerator<AiRunEvent> {
  for (const event of events) {
    yield event;
  }

  yield { type: 'done', aborted: false };
};

const setupAction = async (balance = '10000000ugnot') => {
  const { env, account, network, address } = await setupWallet();
  const { ask, run } = mockChat(env);

  env.gno.state.balances[address] = balance;

  const prepare = async (nativeSend = '2000000', long = false): Promise<AiActionDraft> => {
    const call = (pkg_path: string, func: string, args: string[] | null, send = '') => ({
      type: GnoMessageType.VM_CALL,
      value: { caller: address, send, max_deposit: '', pkg_path, func, args },
    });
    const draft: AiActionDraft = {
      kind: 'action',
      action: 'limit_order',
      id: 'order',
      account,
      network,
      title: 'Create limit order',
      rows: long
        ? Array.from({ length: 11 }, (_, index) => ({ label: `Row ${index + 1}`, value: `Value ${index + 1}` }))
        : [
            { label: 'Sell', value: '2 GNOT' },
            { label: 'Buy', value: 'GNS' },
            { label: 'Limit price', value: '3 GNS per GNOT' },
          ],
      steps: ['Wrap 2 GNOT into WGNOT', 'Approve WGNOT for limit orders', 'Create the limit order'],
      notices: ['The order stays open until it fills or you cancel it.'],
      nativeSend,
      expiresAt: Date.now() + 300_000,
      draft: env.container.transactionService.createDraft(account, network, [
        call(WUGNOT, 'Deposit', null, `${nativeSend}ugnot`),
        call(WUGNOT, 'Approve', [LIMIT, nativeSend]),
        call(LIMIT, 'CreateOrder', ['wugnot', 'gns', nativeSend, '3']),
      ], ''),
    };

    run.mockImplementationOnce(reply({ type: 'draft', draft }));
    await renderScreen(ChatScreen, { env });
    await ask('place a limit order');

    return draft;
  };

  return { env, prepare };
};

beforeEach(resetStores);
afterEach(() => jest.restoreAllMocks());

describe('ChatScreen order and liquidity cards', () => {
  it('draws an order list and a position next to the reply, with amounts in the tokens\' own decimals', async () => {
    const { env, address, run, ask } = await setup();

    run.mockImplementation(reply(
      { type: 'tool', id: 'o', name: 'list_account_orders', status: 'done' },
      { type: 'orders', address, orderKind: 'limit', status: 'active', total: 1, orders: [limitOrder] },
      { type: 'tool', id: 'p', name: 'get_position', status: 'done' },
      { type: 'position', address, position, rewards: [{ tokenPath: GNS, claimable: '2500000' }] },
      { type: 'text', delta: 'Your limit order is 20% filled.' },
    ));
    await renderScreen(ChatScreen, { env });
    await ask('show my orders and position 7');

    expect(await screen.findByText('WGNOT → GNS')).toBeTruthy();
    expect(screen.getByText('Active limit orders')).toBeTruthy();
    expect(screen.getByText('Limit order #12')).toBeTruthy();
    expect(screen.getByText('Partially filled')).toBeTruthy();
    expect(screen.getByText('10 WGNOT')).toBeTruthy();
    expect(screen.getByText('20 GNS')).toBeTruthy();
    expect(screen.getByText('1 WGNOT = 2 GNS')).toBeTruthy();
    expect(screen.getByText('20% (2 WGNOT)')).toBeTruthy();
    expect(screen.getByText('3.9 GNS')).toBeTruthy();
    expect(screen.getByText('Position #7')).toBeTruthy();
    expect(screen.getByText('WGNOT / GNS')).toBeTruthy();
    expect(screen.getByText('#7 · 0.3% fee')).toBeTruthy();
    expect(screen.getByText('$41.25')).toBeTruthy();
    expect(screen.getByText('Ticks -600 to 1200')).toBeTruthy();
    expect(screen.getByText('1.2 WGNOT · 0 GNS')).toBeTruthy();
    expect(screen.getByText('2.5 GNS')).toBeTruthy();
    expect(screen.getAllByTestId('chat-lookup')).toHaveLength(2);
    // The reply text is still shown for a lookup.
    expect(screen.getByText('Your limit order is 20% filled.')).toBeTruthy();
    expect(screen.getByLabelText('Orders, done')).toBeTruthy();
    expect(screen.getByLabelText('Position, done')).toBeTruthy();
  });

  it('displays a lookup without its expiry when the timestamp is outside the date range', async () => {
    const { env, run, ask } = await setup();

    run.mockImplementation(reply({ type: 'order', order: { ...limitOrder, expiresAt: Number.MAX_SAFE_INTEGER } }));
    await renderScreen(ChatScreen, { env });
    await ask('show order 12');

    expect(await screen.findByText('Limit order #12')).toBeTruthy();
    expect(screen.queryByText('Expires')).toBeNull();
  });

  it('marks an amount of a token it cannot resolve as raw instead of guessing its decimals', async () => {
    const { env, address, run, ask } = await setup([[WUGNOT, 'WGNOT']]);

    run.mockImplementation(reply({ type: 'order', order: limitOrder }, { type: 'text', delta: 'Here it is.' }));
    await renderScreen(ChatScreen, { env });
    await ask('show order 12');

    expect(await screen.findByText('Limit order #12')).toBeTruthy();
    expect(await screen.findByText('10 WGNOT')).toBeTruthy();
    expect(screen.getByText('20000000 gns (raw)')).toBeTruthy();
    expect(screen.queryByText(/^1 WGNOT =/)).toBeNull();
    expect(address).toBeTruthy();
  });

  it('keeps several orders lists of one reply as separate cards and counts the orders it does not show', async () => {
    const { env, address, run, ask } = await setup();
    const many = Array.from({ length: 12 }, (_, index): AiLimitOrder => ({ ...limitOrder, orderId: String(100 + index) }));

    run.mockImplementation(reply(
      { type: 'orders', address, orderKind: 'limit', status: 'active', total: 30, orders: many },
      { type: 'orders', address, orderKind: 'limit', status: 'past', total: 1, orders: [{ ...limitOrder, status: 'COMPLETED' }] },
    ));
    await renderScreen(ChatScreen, { env });
    await ask('all my limit orders');

    expect(await screen.findByText('Active limit orders')).toBeTruthy();
    expect(screen.getByText('Past limit orders')).toBeTruthy();
    expect(screen.getByText('+20 more')).toBeTruthy();
    expect(screen.getAllByTestId('chat-lookup-item')).toHaveLength(11);
  });

  it('draws fills with the tokens of an order looked up in the same conversation', async () => {
    const { env, run, ask } = await setup();

    run.mockImplementation(reply(
      { type: 'order', order: limitOrder },
      { type: 'order-fills', orderId: '12', packagePath: LIMIT, total: 1, fills: [{ txHash: 'AB'.repeat(32), amountIn: '2000000', userOutput: '3900000' }] },
    ));
    await renderScreen(ChatScreen, { env });
    await ask('fills of order 12');

    expect(await screen.findByText('Fills of limit order #12')).toBeTruthy();
    // The order's own rows and the fill read the same decimals.
    expect(await screen.findAllByText('2 WGNOT')).toHaveLength(1);
    expect(screen.getAllByText('3.9 GNS')).toHaveLength(2);
  });

  it('draws a pool and the reward totals', async () => {
    const { env, address, run, ask } = await setup();

    run.mockImplementation(reply(
      {
        type: 'pools',
        tokenA: GNS,
        tokenB: WUGNOT,
        pools: [{
          poolPath: POOL,
          tokenA: { path: WUGNOT, symbol: 'WUGNOT', decimals: 6 },
          tokenB: { path: GNS, symbol: 'GNS', decimals: 6 },
          feePercent: '0.3',
          tvl: '1234567.89',
          totalApr: '24.5',
          incentivized: true,
          currentTick: -12,
        }],
      },
      {
        type: 'reward-summary',
        address,
        summary: {
          claimed: { swapFee: '1', internalReward: '0', externalReward: '0', total: '1' },
          claimable: { swapFee: '1.5', internalReward: '2', externalReward: '0', total: '3.5' },
          swapFeePositions: 1,
          stakingPositions: 1,
        },
      },
    ));
    await renderScreen(ChatScreen, { env });
    await ask('pools and rewards');

    expect(await screen.findByText('WUGNOT / GNS')).toBeTruthy();
    expect(screen.getByText('0.3% fee')).toBeTruthy();
    expect(screen.getByText('Incentivized')).toBeTruthy();
    expect(screen.getByText('$1,234,567.89')).toBeTruthy();
    expect(screen.getByText('APR (reported)')).toBeTruthy();
    expect(screen.getByText('24.5')).toBeTruthy();
    expect(screen.queryByText(/24\.5.*%/)).toBeNull();
    expect(screen.getByText('Liquidity rewards')).toBeTruthy();
    expect(screen.getByText('$3.50')).toBeTruthy();
    expect(screen.getByText(/USD values are estimates/)).toBeTruthy();
  });
});

describe('ChatHistoryDetailScreen order and liquidity cards', () => {
  it('restores the cards of a past conversation from the tool results', async () => {
    const { env, address } = await setupWallet(createTestContainer());
    const params = { conversationId: 'from-another-device', startedAt: '2026-12-04T09:06:00Z' };
    const { swapService } = env.container;

    jest.spyOn(swapService, 'isSupported').mockReturnValue(true);
    jest.spyOn(swapService, 'getTokens').mockResolvedValue([swapToken(env.container.networkService.getCurrentNetwork(), WUGNOT, 'WGNOT'), swapToken(env.container.networkService.getCurrentNetwork(), GNS, 'GNS')]);
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find(button => button.text === 'Sign in')?.onPress?.();
    });
    env.http
      .on(`${BASE}/auth/challenge`, (init?: HttpRequest) => {
        const { signer, chain_id } = init?.body as { signer: string; chain_id: string };

        return { signer, chain_id, challenge_id: chain_id, origin: BASE, purpose: 'auth/SignIn', data: `Sign in to Onbloc AI Service at ${BASE}. Nonce: test` };
      })
      .on(`${BASE}/auth/verify`, (init?: HttpRequest) => ({ access_token: `jwt.${(init?.body as { challenge_id: string }).challenge_id}.token`, token_type: 'Bearer', expires_in: 3600 }))
      .on(`${BASE}/threads/${params.conversationId}/state`, {
        values: {
          messages: [
            { type: 'human', content: 'What are my DCA orders?' },
            { type: 'ai', tool_calls: [{ id: 'dca', name: 'list_account_orders', args: { kind: 'dca', address } }] },
            {
              type: 'tool',
              tool_call_id: 'dca',
              name: 'list_account_orders',
              content: JSON.stringify({
                kind: 'dca',
                address,
                status: 'active',
                size: 10,
                items: [{ kind: 'dca', order_id: '11', package_path: 'gno.land/r/gnoswap/order/dca', status: 'ACTIVE', input_token: WUGNOT, output_token: GNS, interval: 3600, amount_per_execution: '1000000', execution_count: 10, executed_count: 2, sold_amount: '2000000', purchased_amount: '3900000', claimable_amount: '2000000', next_execution_at: 1740003600, return_rate: '8.5' }],
                page_info: { current_page: 1, total_items: 1, total_pages: 1 },
              }),
            },
            { type: 'ai', tool_calls: [{ id: 'bad', name: 'list_account_positions', args: {} }] },
            { type: 'tool', tool_call_id: 'bad', name: 'list_account_positions', content: JSON.stringify({ error: 'lookup_unavailable' }), status: 'error' },
            { type: 'ai', content: 'You have one DCA order.' },
          ],
        },
      });
    await renderScreen(ChatHistoryDetailScreen, { env, params });

    expect(await screen.findByText('Active DCA orders')).toBeTruthy();
    expect(await screen.findByText('1 WGNOT')).toBeTruthy();
    expect(screen.getByText('Every hour')).toBeTruthy();
    expect(screen.getByText('2 of 10')).toBeTruthy();
    expect(screen.getByText('2 GNS')).toBeTruthy();
    expect(screen.getByText('Return (reported)')).toBeTruthy();
    expect(screen.getByText('8.5')).toBeTruthy();
    expect(screen.getByText('You have one DCA order.')).toBeTruthy();
    expect(screen.getByLabelText('Orders, done')).toBeTruthy();
    expect(screen.getByLabelText('Liquidity positions, error')).toBeTruthy();
    expect(screen.getAllByTestId('chat-lookup')).toHaveLength(1);
  });
});

describe('ChatScreen prepared GnoSwap actions', () => {
  it('reviews each step and signs every message in one transaction', async () => {
    const { env, prepare } = await setupAction();
    const sign = jest.spyOn(env.container.transactionService, 'signAndBroadcast');
    const order = await prepare();
    const card = await screen.findByTestId('chat-draft-order');

    expect(within(card).getByText('Create limit order')).toBeTruthy();
    expect(within(card).getByText('3 GNS per GNOT')).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('chat-draft-review-order'));

    const review = within(await screen.findByTestId('review-body'));

    expect(review.getByText('You sign')).toBeTruthy();
    expect(review.getByText('Sell')).toBeTruthy();
    expect(review.getByText('Step 1')).toBeTruthy();
    expect(review.getByText('Wrap 2 GNOT into WGNOT')).toBeTruthy();
    expect(review.getByText('Step 3')).toBeTruthy();
    expect(review.getByText('The order stays open until it fills or you cancel it.')).toBeTruthy();
    expect(review.getByText('Sends')).toBeTruthy();
    expect(review.getByText('Network fee')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('review-confirm'));

    await waitFor(() => expect(within(card).getByText('Sent')).toBeTruthy());
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0][0].messages).toEqual(order.draft.messages);
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('requires enough native balance to cover the coins the action spends', async () => {
    const { env, prepare } = await setupAction('1000000ugnot');
    const sign = jest.spyOn(env.container.transactionService, 'signAndBroadcast');

    await prepare('5000000');
    await fireEvent.press(await screen.findByTestId('chat-draft-review-order'));
    await fireEvent.press(await screen.findByTestId('review-confirm'));

    expect(await screen.findByText('Insufficient GNOT balance')).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(within(screen.getByTestId('chat-draft-order')).queryByText('Sent')).toBeNull();
  });

  it('dismisses an action without signing', async () => {
    const { env, prepare } = await setupAction();

    await prepare();
    await fireEvent.press(await screen.findByTestId('chat-draft-dismiss-order'));

    expect(within(screen.getByTestId('chat-draft-order')).getByText('Dismissed')).toBeTruthy();
    expect(screen.queryByTestId('chat-draft-review-order')).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('caps a long card and leaves the rest to the review', async () => {
    const { prepare } = await setupAction();

    await prepare(undefined, true);

    const card = await screen.findByTestId('chat-draft-order');

    expect(within(card).getByText('Row 7')).toBeTruthy();
    expect(within(card).queryByText('Row 8')).toBeNull();
    expect(within(card).getByText('4 more in the review')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('chat-draft-review-order'));
    expect(await within(await screen.findByTestId('review-body')).findByText('Row 11')).toBeTruthy();
  });
});
