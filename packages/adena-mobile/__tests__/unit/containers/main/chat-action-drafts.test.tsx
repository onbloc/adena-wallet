import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { ChatScreen } from '../../../../src/containers/main/chat-screen';
import { AiActionDraft, AiRunEvent } from '../../../../src/domain/ai';
import { GnoMessageType } from '../../../../src/repositories/chain/gno/gno-messages';
import { renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const POOL_REALM = 'gno.land/r/gnoswap/v1/limit_order';
const WRAPPER = 'gno.land/r/gnoland/wugnot';

const setup = async (balance = '10000000ugnot') => {
  const { env, account, network, address } = await setupWallet(createTestContainer());

  env.gno.state.balances[address] = balance;

  const service = env.container.aiAssistantService;
  const done: AiRunEvent = { type: 'done', aborted: false };
  const run = jest.spyOn(service, 'run');

  jest.spyOn(service, 'startConversation').mockResolvedValue('thread-1');
  jest.spyOn(service, 'getRunLimits').mockResolvedValue(undefined);

  // Approve GNS, wrap native coins, then create the order: three realm calls signed together.
  const call = (pkg_path: string, func: string, args: string[], send = ''): AiActionDraft['draft']['messages'][number] => ({
    type: GnoMessageType.VM_CALL,
    value: { caller: address, send, max_deposit: '', pkg_path, func, args },
  });
  const orderFor = async (id: string, nativeSend = '2000000'): Promise<AiActionDraft> => {
    const base = await env.container.transactionService.createTransferDraft({
      account,
      network,
      token: { ...network.nativeToken, name: 'Gno.land', family: network.family, type: 'native' as const, isNative: true, networkId: network.id },
      toAddress: address,
      amount: '1',
    });

    return {
      kind: 'action',
      action: 'limit_order',
      id,
      account,
      network,
      title: 'Create limit order',
      rows: [
        { label: 'Sell', value: '2 GNOT' },
        { label: 'Buy', value: 'GNS' },
        { label: 'Limit price', value: '3 GNS per GNOT' },
      ],
      steps: ['Wrap 2 GNOT into WGNOT', 'Approve WGNOT for limit orders', 'Create the limit order'],
      notices: ['The order stays open until it fills or you cancel it.'],
      nativeSend,
      expiresAt: Date.now() + 300_000,
      draft: {
        ...base,
        messages: [
          call(WRAPPER, 'Deposit', [], `${nativeSend}ugnot`),
          call(WRAPPER, 'Approve', [POOL_REALM, nativeSend]),
          call(POOL_REALM, 'CreateOrder', ['wugnot', 'gns', nativeSend, '3']),
        ],
      },
    };
  };
  const ask = async (): Promise<void> => {
    await fireEvent.changeText(screen.getByTestId('chat-input'), 'place a limit order');
    await fireEvent.press(screen.getByTestId('chat-send'));
  };
  const prepare = async (draft: AiActionDraft): Promise<void> => {
    run.mockImplementationOnce(async function* () {
      yield { type: 'draft', draft };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask();
  };

  return { env, orderFor, prepare };
};

describe('ChatScreen prepared GnoSwap actions', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('shows the action as a card, reviews its rows, steps, warnings and fee, and signs every message in one transaction', async () => {
    const { env, orderFor, prepare } = await setup();
    const order = await orderFor('order');
    const sign = jest.spyOn(env.container.transactionService, 'signAndBroadcast');

    await prepare(order);
    const card = await screen.findByTestId('chat-draft-order');

    expect(within(card).getByText('Create limit order')).toBeTruthy();
    expect(within(card).getByText('3 GNS per GNOT')).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('chat-draft-review-order'));
    await screen.findByTestId('review-confirm');

    const review = within(screen.getByTestId('review-body'));

    expect(review.getByText('You sign')).toBeTruthy();
    expect(review.getByText('Sell')).toBeTruthy();
    expect(review.getByText('Step 1')).toBeTruthy();
    expect(review.getByText('Wrap 2 GNOT into WGNOT')).toBeTruthy();
    expect(review.getByText('Step 3')).toBeTruthy();
    expect(review.getByText('The order stays open until it fills or you cancel it.')).toBeTruthy();
    expect(review.getByText('Sends')).toBeTruthy();
    expect(review.getByText('Network fee')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('review-confirm'));

    await waitFor(() => expect(within(screen.getByTestId('chat-draft-order')).getByText('Sent')).toBeTruthy());
    expect(sign).toHaveBeenCalledTimes(1);
    expect(sign.mock.calls[0][0].messages).toEqual(order.draft.messages);
    expect(env.gno.state.broadcasts).toHaveLength(1);
  });

  it('refuses before signing when the native balance cannot cover the coins the action spends', async () => {
    const { env, orderFor, prepare } = await setup('1000000ugnot');
    const sign = jest.spyOn(env.container.transactionService, 'signAndBroadcast');

    await prepare(await orderFor('order', '5000000'));
    await fireEvent.press(await screen.findByTestId('chat-draft-review-order'));
    await fireEvent.press(await screen.findByTestId('review-confirm'));

    expect(await screen.findByText('Insufficient GNOT balance')).toBeTruthy();
    expect(sign).not.toHaveBeenCalled();
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(within(screen.getByTestId('chat-draft-order')).queryByText('Sent')).toBeNull();
  });

  it('dismisses an action on request and signs nothing', async () => {
    const { env, orderFor, prepare } = await setup();

    await prepare(await orderFor('order'));
    await fireEvent.press(await screen.findByTestId('chat-draft-dismiss-order'));

    expect(within(screen.getByTestId('chat-draft-order')).getByText('Dismissed')).toBeTruthy();
    expect(screen.queryByTestId('chat-draft-review-order')).toBeNull();
    expect(env.gno.state.broadcasts).toHaveLength(0);
  });

  it('caps a long card at a few rows and leaves the rest to the review', async () => {
    const { orderFor, prepare } = await setup();
    const order = await orderFor('order');

    order.rows = Array.from({ length: 11 }, (_, index) => ({ label: `Row ${index + 1}`, value: `Value ${index + 1}` }));
    await prepare(order);
    const card = await screen.findByTestId('chat-draft-order');

    expect(within(card).getByText('Row 7')).toBeTruthy();
    expect(within(card).queryByText('Row 8')).toBeNull();
    expect(within(card).getByText('4 more in the review')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('chat-draft-review-order'));
    expect(await within(await screen.findByTestId('review-body')).findByText('Row 11')).toBeTruthy();
  });
});
