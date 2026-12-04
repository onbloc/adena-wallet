import { AiHistoryConversation } from '../../../src/domain/ai-history';
import { toChatTranscript } from '../../../src/presenters/chat.presenter';

const transfer = { id: 't1', type: 'TRANSFER', title: 'Send', status: 'SUCCESS', direction: 'out', hash: 'h' } as const;

describe('toChatTranscript', () => {
  const conversation: AiHistoryConversation = {
    id: 'c',
    startedAt: '2026-12-04T09:06:00Z',
    turns: [
      {
        id: 'turn-1',
        at: '2026-12-04T09:06:00Z',
        prompt: 'show my transactions',
        text: 'Here they are.',
        tools: [{ id: 'x', label: 'Transactions', status: 'done' }],
        warnings: ['careful'],
        activities: { address: 'g1abc', activities: [{ ...transfer, hash: 'h1' }] },
        balances: { account: 'g1abc', assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '1', decimals: 6 }] },
        nfts: { address: 'g1abc', items: [] },
        transaction: { ...transfer, hash: 'h2' },
        swap: { from: 'GNOT', to: 'GNS', amount: '1' },
        drafts: [
          { id: 'd1', title: 'Send 1 GNOT', rows: [], state: 'pending' },
          { id: 'd2', title: 'Send 2 GNOT', rows: [], state: 'sent' },
        ],
      },
      { id: 'turn-2', at: '2026-12-04T09:07:00Z', prompt: 'and now?', text: '', error: 'Request failed' },
    ],
  };

  it('turns every reply into a question and its answer, in order', () => {
    const { messages } = toChatTranscript(conversation);

    expect(messages.map(message => [message.id, message.role, message.text])).toEqual([
      ['turn-1-user', 'user', 'show my transactions'],
      ['turn-1', 'assistant', 'Here they are.'],
      ['turn-2-user', 'user', 'and now?'],
      ['turn-2', 'assistant', ''],
    ]);
    expect(messages[1]).toMatchObject({ tools: [{ label: 'Transactions' }], warnings: ['careful'], swap: { title: 'Swap 1 GNOT → GNS' } });
    expect(messages[3].error).toBe('Request failed');
  });

  it('reads a draft nobody settled as dismissed and keeps a settled one', () => {
    const { messages } = toChatTranscript(conversation);

    expect(messages[1].drafts?.map(draft => [draft.id, draft.state])).toEqual([['d1', 'dismissed'], ['d2', 'sent']]);
  });

  it('keeps what each reply\'s lookups returned for the cards, under that reply', () => {
    const { sets } = toChatTranscript(conversation);

    expect(Object.keys(sets.activities)).toEqual(['turn-1']);
    expect(sets.balances['turn-1'].assets[0].symbol).toBe('GNOT');
    expect(sets.transactions['turn-1'].hash).toBe('h2');
    expect(sets.nfts['turn-1'].address).toBe('g1abc');
    expect(sets.activities['turn-2']).toBeUndefined();
  });
});
