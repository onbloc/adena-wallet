import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { ChatHistoryDetailScreen } from '../../../../src/containers/main/chat-history-detail-screen';
import { ChatHistoryScreen } from '../../../../src/containers/main/chat-history-screen';
import { Activity } from '../../../../src/domain/activity';
import { AiHistoryTurn } from '../../../../src/domain/ai-history';
import { renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';
import { createTestContainer } from '../../../helpers/test-container';

const setup = async () => {
  const { env, account, network } = await setupWallet(createTestContainer());
  const scope = { networkId: network.id, accountId: account.id };
  const { aiHistoryService } = env.container;
  const save = (turn: Partial<AiHistoryTurn> & { id: string }, conversationId = aiHistoryService.startConversation()): string => {
    aiHistoryService.saveTurn(scope, conversationId, { at: '2026-12-04T09:06:00Z', prompt: `ask ${turn.id}`, text: `answer ${turn.id}`, ...turn });

    return conversationId;
  };

  return { env, scope, save, aiHistoryService };
};

describe('ChatHistoryScreen', () => {
  beforeEach(resetStores);

  it('says so when there is nothing earlier, and offers nothing to delete', async () => {
    const { env } = await setup();

    await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText('No earlier conversations')).toBeTruthy();
    expect(screen.getByTestId('chat-history-clear')).toBeDisabled();
  });

  it('lists the earlier conversations by their first question, and opens the one tapped', async () => {
    const { env, save } = await setup();
    const first = save({ id: 'one', prompt: 'what do I hold?' });
    const second = save({ id: 'two', prompt: 'send 1 GNOT to carol' });

    save({ id: 'three' }, second);

    const { navigation } = await renderScreen(ChatHistoryScreen, { env });

    expect(await screen.findByText('what do I hold?')).toBeTruthy();
    expect(screen.getByText('send 1 GNOT to carol')).toBeTruthy();
    expect(screen.getByText(/2 questions/)).toBeTruthy();
    expect(screen.getByText(/1 question$/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`chat-history-${first}`));
    expect(navigation.navigate).toHaveBeenCalledWith('ChatHistoryDetail', { conversationId: first });
  });

  it('deletes the history only after the user confirms', async () => {
    const { env, scope, save, aiHistoryService } = await setup();

    save({ id: 'one', prompt: 'what do I hold?' });
    await renderScreen(ChatHistoryScreen, { env });

    await fireEvent.press(await screen.findByTestId('chat-history-clear'));
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(aiHistoryService.list(scope)).toHaveLength(1);

    await fireEvent.press(screen.getByTestId('chat-history-clear'));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(aiHistoryService.list(scope)).toEqual([]));
    expect(await screen.findByText('No earlier conversations')).toBeTruthy();
  });
});

describe('ChatHistoryDetailScreen', () => {
  beforeEach(resetStores);

  const received: Activity = { hash: 'a'.repeat(64), type: 'TRANSFER', title: 'Receive', status: 'SUCCESS', direction: 'in', amount: { value: '399000000', denom: 'ugnot' }, timestamp: '2025-01-02T10:00:00Z' };

  it('draws the conversation as it was, with its cards, and has nothing to type into', async () => {
    const { env, save } = await setup();
    const id = save({
      id: 'turn-1',
      prompt: 'show my transactions',
      text: 'Here they are.',
      tools: [{ id: 't', label: 'Transactions', status: 'done' }],
      activities: { address: 'g12dz0vh9gk50wsjc7jvefs7l8fafraalcrvtypr', activities: [received] },
    });

    await renderScreen(ChatHistoryDetailScreen, { env, params: { conversationId: id } });

    expect(await screen.findByText('show my transactions')).toBeTruthy();
    expect(screen.getByText('Here they are.')).toBeTruthy();
    expect(screen.getByLabelText('Transactions, done')).toBeTruthy();
    expect(screen.getByText('Receive')).toBeTruthy();
    expect(screen.getByText('January 2025')).toBeTruthy();
    expect(screen.queryByTestId('chat-input')).toBeNull();
  });

  it('opens the transaction detail of a tapped row', async () => {
    const { env, save } = await setup();
    const id = save({ id: 'turn-1', activities: { activities: [received] } });
    const { navigation } = await renderScreen(ChatHistoryDetailScreen, { env, params: { conversationId: id } });

    await fireEvent.press(await screen.findByText('Receive'));

    expect(navigation.navigate).toHaveBeenCalledWith('ActivityDetail', { activity: received });
  });

  it('shows a transaction looked up by its hash in place, as in the chat', async () => {
    const { env, save } = await setup();
    const id = save({ id: 'turn-1', text: '', transaction: { ...received, title: 'Sent', direction: 'out', amount: { value: '15000000', denom: 'ugnot' }, height: 1840188 } });

    await renderScreen(ChatHistoryDetailScreen, { env, params: { conversationId: id } });

    expect(await screen.findByText('15 GNOT')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('1840188')).toBeTruthy();
  });

  it('shows a draft nobody settled as dismissed, so nothing in the past can be signed', async () => {
    const { env, save } = await setup();
    const id = save({
      id: 'turn-1',
      drafts: [
        { id: 'pending', title: 'Send 1 GNOT', rows: [{ label: 'To', value: 'g1abc' }], state: 'pending' },
        { id: 'settled', title: 'Send 2 GNOT', rows: [], state: 'sent' },
      ],
    });

    await renderScreen(ChatHistoryDetailScreen, { env, params: { conversationId: id } });

    expect(await screen.findByText('Send 1 GNOT')).toBeTruthy();
    expect(screen.getByText('Dismissed')).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.queryByTestId('chat-draft-review-pending')).toBeNull();
  });

  it('shows nothing for a conversation that is gone', async () => {
    const { env } = await setup();

    await renderScreen(ChatHistoryDetailScreen, { env, params: { conversationId: 'missing' } });

    expect(await screen.findByTestId('chat-history-detail-page')).toBeTruthy();
    expect(screen.queryByText(/ask/)).toBeNull();
  });
});
