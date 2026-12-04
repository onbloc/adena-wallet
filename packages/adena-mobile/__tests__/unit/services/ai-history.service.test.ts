import { AiHistoryTurn } from '../../../src/domain/ai-history';
import { StorageAiHistoryRepository } from '../../../src/repositories/ai-history.repository';
import { AiHistoryService, MAX_HISTORY_CONVERSATIONS, MAX_HISTORY_TURNS } from '../../../src/services/ai-history.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';

const scope = { networkId: 'gnoland-1', accountId: 'a' };

const turn = (id: string, overrides: Partial<AiHistoryTurn> = {}): AiHistoryTurn => ({ id, at: `2026-12-04T09:0${id.length % 10}:00Z`, prompt: `ask ${id}`, text: `answer ${id}`, ...overrides });

const setup = () => {
  const store = new MemoryKeyValueStore();

  return { store, service: new AiHistoryService(new StorageAiHistoryRepository(store)) };
};

describe('AiHistoryService', () => {
  it('stores a conversation with its first reply, so a conversation that is only opened leaves nothing', () => {
    const { service } = setup();

    service.startConversation();
    expect(service.list(scope)).toEqual([]);

    const id = service.startConversation();

    service.saveTurn(scope, id, turn('t1', { at: '2026-12-04T09:06:00Z' }));
    expect(service.list(scope)).toEqual([{ id, startedAt: '2026-12-04T09:06:00Z', title: 'ask t1', turnCount: 1 }]);
  });

  it('adds replies to their conversation, replacing a reply saved again, and lists the newest conversation first', () => {
    const { service } = setup();
    const first = service.startConversation();
    const second = service.startConversation();

    service.saveTurn(scope, first, turn('a'));
    service.saveTurn(scope, second, turn('b'));
    service.saveTurn(scope, first, turn('c'));
    service.saveTurn(scope, first, turn('c', { text: 'updated' }));

    expect(service.list(scope).map(item => [item.id, item.turnCount])).toEqual([[second, 1], [first, 2]]);
    expect(service.get(scope, first)?.turns.map(item => [item.id, item.text])).toEqual([['a', 'answer a'], ['c', 'updated']]);
  });

  it('titles a conversation by its first question, cut short', () => {
    const { service } = setup();
    const id = service.startConversation();

    service.saveTurn(scope, id, turn('a', { prompt: `  ${'x'.repeat(200)}  ` }));

    expect(service.list(scope)[0].title).toBe('x'.repeat(80));
  });

  it('keeps the most recent conversations and replies only', () => {
    const { service } = setup();
    const first = service.startConversation();

    for (let index = 0; index < MAX_HISTORY_TURNS + 5; index++) {
      service.saveTurn(scope, first, turn(`turn-${index}`));
    }

    const turns = service.get(scope, first)!.turns;

    expect(turns).toHaveLength(MAX_HISTORY_TURNS);
    expect(turns[0].id).toBe('turn-5');

    const ids = Array.from({ length: MAX_HISTORY_CONVERSATIONS + 2 }, () => service.startConversation());

    ids.forEach(id => service.saveTurn(scope, id, turn('x')));
    expect(service.list(scope)).toHaveLength(MAX_HISTORY_CONVERSATIONS);
    expect(service.get(scope, first)).toBeUndefined();
    expect(service.get(scope, ids.at(-1)!)).toBeDefined();
  });

  it('records the last state of a draft the user settled after its reply was saved, and leaves other drafts alone', () => {
    const { service } = setup();
    const id = service.startConversation();
    const draft = (draftId: string) => ({ id: draftId, title: 'Send 1 GNOT', rows: [], state: 'pending' as const });

    service.saveTurn(scope, id, turn('a', { drafts: [draft('d1'), draft('d2')] }));
    service.settleDraft(scope, id, 'd1', 'sent', undefined);
    service.settleDraft(scope, id, 'missing', 'sent');

    expect(service.get(scope, id)!.turns[0].drafts).toEqual([{ ...draft('d1'), state: 'sent' }, draft('d2')]);
  });

  it('keeps accounts and networks apart, and clears or removes them', () => {
    const { service } = setup();
    const other = { networkId: 'onyx-1', accountId: 'a' };
    const another = { networkId: 'gnoland-1', accountId: 'b' };

    [scope, other, another].forEach(item => service.saveTurn(item, service.startConversation(), turn('a')));
    service.clear(scope);

    expect(service.list(scope)).toEqual([]);
    expect(service.list(other)).toHaveLength(1);
    service.removeAccount('a');
    expect(service.list(other)).toEqual([]);
    expect(service.list(another)).toHaveLength(1);
  });
});
