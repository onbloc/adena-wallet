import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, AppStateStatus } from 'react-native';

import { ChatScreen } from '../../../../src/containers/main/chat-screen';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../../../../src/domain/activity';
import { AiRunEvent } from '../../../../src/domain/ai';
import { ASSISTANT_UNAVAILABLE_MESSAGE } from '../../../../src/services/ai-assistant.service';
import { renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const setup = async () => {
  const { env, account, network, address } = await setupWallet(createTestContainer());
  const service = env.container.aiAssistantService;
  const done: AiRunEvent = { type: 'done', aborted: false };
  const start = jest.spyOn(service, 'startConversation').mockResolvedValue('thread-1');
  const run = jest.spyOn(service, 'run');
  const history = env.container.aiHistoryService;
  const scope = { networkId: network.id, accountId: account.id };
  const ask = async (text: string): Promise<void> => {
    await fireEvent.changeText(screen.getByTestId('chat-input'), text);
    await fireEvent.press(screen.getByTestId('chat-send'));
  };

  return { env, address, done, start, run, history, scope, ask };
};

describe('ChatScreen', () => {
  beforeEach(resetStores);
  afterEach(() => jest.restoreAllMocks());

  it('answers a question as it streams in, with the lookups it made, and keeps the reply in the history', async () => {
    const { env, done, start, run, history, scope, ask } = await setup();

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
    await waitFor(() => expect(history.list(scope)).toEqual([expect.objectContaining({ id: 'thread-1', title: 'What is my GNOT balance?', turnCount: 1 })]));
    expect(history.get(scope, 'thread-1')?.turns[0]).toMatchObject({ prompt: 'What is my GNOT balance?', text: 'You hold 10 GNOT.', tools: [{ id: 'c1', label: 'Balance', status: 'done' }] });
  });

  it('draws the balances a lookup returned as the token list', async () => {
    const { env, done, run, address, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'balances', account: address, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '10000000', decimals: 6 }] };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('show my balances');

    expect(await screen.findByTestId('chat-assets')).toBeTruthy();
    expect(await screen.findByText('10 GNOT')).toBeTruthy();
  });

  it('shows the coin and the token transfers of one reply as one list, newest first, without repeating a transaction', async () => {
    const { env, done, run, address, history, scope, ask } = await setup();
    const transfer = (hash: string, timestamp: string): Activity => ({ hash, type: ActivityType.TRANSFER, title: 'Received', status: ActivityStatus.SUCCESS, direction: ActivityDirection.IN, amount: { value: '1', denom: 'ugnot' }, timestamp });

    run.mockImplementationOnce(async function* () {
      yield { type: 'activities', address, activities: [transfer('a', '2026-09-17T15:43:17Z'), transfer('b', '2026-09-17T15:40:00Z')] };
      yield { type: 'activities', address, activities: [transfer('c', '2026-09-17T15:43:44Z'), transfer('a', '2026-09-17T15:43:17Z')] };
      yield done;
    });
    await renderScreen(ChatScreen, { env });
    await ask('my transfers');

    expect(await screen.findByTestId('chat-activities')).toBeTruthy();
    await waitFor(() => expect(history.get(scope, 'thread-1')?.turns[0].activities?.activities.map(item => item.hash)).toEqual(['c', 'a', 'b']));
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

  it('shows the error under the reply and keeps it in the history when the assistant is unavailable', async () => {
    const { env, run, history, scope, ask } = await setup();

    run.mockImplementationOnce(async function* () {
      yield { type: 'error', message: ASSISTANT_UNAVAILABLE_MESSAGE };
    });
    await renderScreen(ChatScreen, { env });
    await ask('hello');

    expect(await screen.findByText(ASSISTANT_UNAVAILABLE_MESSAGE)).toBeTruthy();
    await waitFor(() => expect(history.get(scope, 'thread-1')?.turns[0].error).toBe(ASSISTANT_UNAVAILABLE_MESSAGE));
  });

  it('shows an error and leaves no conversation behind when the server cannot start one', async () => {
    const { env, start, run, history, scope, ask } = await setup();

    start.mockRejectedValueOnce(new Error('offline'));
    await renderScreen(ChatScreen, { env });
    await ask('hello');

    expect(await screen.findByText('offline')).toBeTruthy();
    expect(run).not.toHaveBeenCalled();
    expect(history.list(scope)).toEqual([]);
    expect(screen.getByTestId('chat-send')).toBeTruthy();
  });

  it('stops the running reply on Stop and says so when nothing had arrived', async () => {
    const { env, run, history, scope, ask } = await setup();

    run.mockImplementationOnce(async function* ({ signal }) {
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve()));
      yield { type: 'done', aborted: true };
    });
    await renderScreen(ChatScreen, { env });
    await ask('slow one');
    await fireEvent.press(await screen.findByTestId('chat-stop'));

    expect(await screen.findByText('Response stopped.')).toBeTruthy();
    await waitFor(() => expect(history.get(scope, 'thread-1')?.turns[0].text).toBe('Response stopped.'));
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
