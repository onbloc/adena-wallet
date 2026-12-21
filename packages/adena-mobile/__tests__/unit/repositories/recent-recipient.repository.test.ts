import { StorageKey } from '../../../src/migration/storage-keys';
import { StorageRecentRecipientRepository } from '../../../src/repositories/recent-recipient.repository';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';

describe('StorageRecentRecipientRepository', () => {
  it('keeps addresses per network and defaults to empty', () => {
    const repository = new StorageRecentRecipientRepository(new MemoryKeyValueStore());

    expect(repository.get('n1')).toEqual([]);
    repository.save('n1', ['g1a', 'g1b']);
    repository.save('n2', ['atone1c']);
    expect(repository.get('n1')).toEqual(['g1a', 'g1b']);
    expect(repository.get('n2')).toEqual(['atone1c']);
  });

  it.each(['oops', 'null', '[]', '{"n1":"x"}', '{"n1":[1,"g1a",null]}'])('survives corrupt data %p', (raw) => {
    const store = new MemoryKeyValueStore();

    store.setString(StorageKey.RECENT_RECIPIENTS, raw);
    const repository = new StorageRecentRecipientRepository(store);

    expect(repository.get('n1')).toEqual(raw.includes('g1a') ? ['g1a'] : []);
    repository.save('n1', ['g1z']);
    expect(repository.get('n1')).toEqual(['g1z']);
  });
});
