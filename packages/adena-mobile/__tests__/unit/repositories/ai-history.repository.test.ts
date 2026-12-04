import { AiHistoryConversation } from '../../../src/domain/ai-history';
import { AI_HISTORY_KEY_PREFIX } from '../../../src/migration/storage-keys';
import { StorageAiHistoryRepository } from '../../../src/repositories/ai-history.repository';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';

const conversation = (id: string): AiHistoryConversation => ({
  id,
  startedAt: '2026-12-04T09:06:00Z',
  turns: [{ id: `${id}-turn`, at: '2026-12-04T09:06:00Z', prompt: 'hi', text: 'hello' }],
});

describe('StorageAiHistoryRepository', () => {
  it('keeps what was saved, and nothing for a scope that was never used', () => {
    const repository = new StorageAiHistoryRepository(new MemoryKeyValueStore());
    const scope = { networkId: 'gnoland-1', accountId: 'a' };

    expect(repository.load(scope)).toEqual([]);
    repository.save(scope, [conversation('one')]);
    expect(repository.load(scope)).toEqual([conversation('one')]);
  });

  it('isolates network/account scopes even when identifiers contain dots', () => {
    const repository = new StorageAiHistoryRepository(new MemoryKeyValueStore());
    const first = { networkId: 'a.b', accountId: 'c' };
    const second = { networkId: 'a', accountId: 'b.c' };

    repository.save(first, [conversation('first')]);
    repository.save(second, [conversation('second')]);
    repository.clear(first);

    expect(repository.load(first)).toEqual([]);
    expect(repository.load(second)).toEqual([conversation('second')]);
  });

  it('reads damaged storage as no history rather than failing, and drops entries that are not conversations', () => {
    const store = new MemoryKeyValueStore();
    const repository = new StorageAiHistoryRepository(store);
    const scope = { networkId: 'gnoland-1', accountId: 'a' };
    const key = `${AI_HISTORY_KEY_PREFIX}${JSON.stringify([scope.networkId, scope.accountId])}`;

    store.setString(key, '{not json');
    expect(repository.load(scope)).toEqual([]);
    store.setString(key, JSON.stringify({ id: 'x' }));
    expect(repository.load(scope)).toEqual([]);
    store.setString(key, JSON.stringify([conversation('ok'), { id: 'no-turns' }, null, 'x']));
    expect(repository.load(scope)).toEqual([conversation('ok')]);
  });

  it('removes exactly one account across networks without matching identifier suffixes', () => {
    const store = new MemoryKeyValueStore();
    const repository = new StorageAiHistoryRepository(store);
    const first = { networkId: 'mainnet', accountId: 'a' };
    const second = { networkId: 'testnet', accountId: 'a' };
    const other = { networkId: 'mainnet', accountId: 'prefix.a' };

    [first, second, other].forEach(scope => repository.save(scope, [conversation('c')]));
    store.setString('unrelated.a', 'keep');
    store.setString(`${AI_HISTORY_KEY_PREFIX}{corrupt`, 'keep');
    repository.removeAccount('a');

    expect(repository.load(first)).toEqual([]);
    expect(repository.load(second)).toEqual([]);
    expect(repository.load(other)).toEqual([conversation('c')]);
    expect(store.getString('unrelated.a')).toBe('keep');
  });
});
