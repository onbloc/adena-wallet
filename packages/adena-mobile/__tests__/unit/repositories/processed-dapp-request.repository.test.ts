import { isAppError } from '../../../src/core/errors';
import { StorageKey } from '../../../src/migration/storage-keys';
import {
  MemoryProcessedDappRequestRepository,
  PROCESSED_REQUEST_CLOCK_SKEW_MS,
  ProcessedDappRequestState,
  ProcessedOverflow,
  StorageProcessedDappRequestRepository,
} from '../../../src/repositories/processed-dapp-request.repository';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';

const DONE = { state: ProcessedDappRequestState.DONE };

describe('StorageProcessedDappRequestRepository', () => {
  it('keeps the state of each request across instances', () => {
    const store = new MemoryKeyValueStore();
    const pending = {
      state: ProcessedDappRequestState.PENDING, tx: { hash: 'HASH' }, error: { code: 'TRANSACTION_PENDING', message: 'pending' }, digest: 'ab'.repeat(32),
    };

    new StorageProcessedDappRequestRepository(store).set('a', { state: ProcessedDappRequestState.IN_PROGRESS });
    new StorageProcessedDappRequestRepository(store).set('a', pending);
    expect(new StorageProcessedDappRequestRepository(store).get('a')).toEqual(pending);
    expect(new StorageProcessedDappRequestRepository(store).get('b')).toBeUndefined();
  });

  it('reads entries stored before states as answered', () => {
    const store = new MemoryKeyValueStore();

    store.setString('processed-dapp-requests', JSON.stringify([{ key: 'a', at: Date.now() }]));
    expect(new StorageProcessedDappRequestRepository(store).get('a')).toEqual({ state: 'done' });
  });

  it('remembers keys across instances on the same store', () => {
    const store = new MemoryKeyValueStore();

    new StorageProcessedDappRequestRepository(store).set('a', DONE);
    expect(new StorageProcessedDappRequestRepository(store).has('a')).toBe(true);
    expect(new StorageProcessedDappRequestRepository(store).has('b')).toBe(false);
  });

  it('forgets keys after the TTL and the clock skew allowance', () => {
    let now = 1_000;
    const repository = new StorageProcessedDappRequestRepository(new MemoryKeyValueStore(), () => now, 100);

    repository.set('a', DONE);
    now = 1_100;
    expect(repository.has('a')).toBe(true);
    now = 1_099 + PROCESSED_REQUEST_CLOCK_SKEW_MS;
    expect(repository.has('a')).toBe(true);
    now = 1_100 + PROCESSED_REQUEST_CLOCK_SKEW_MS;
    expect(repository.has('a')).toBe(false);
  });

  it('refuses a new key instead of pushing out one still kept', () => {
    const store = new MemoryKeyValueStore();
    const repository = new StorageProcessedDappRequestRepository(store, Date.now, 60_000, 2);

    ['a', 'b'].forEach(key => repository.set(key, DONE));
    const error = (() => {
      try {
        repository.set('c', { state: ProcessedDappRequestState.IN_PROGRESS });
        return undefined;
      }
      catch (caught) {
        return caught;
      }
    })();

    expect(isAppError(error, 'TOO_MANY_REQUESTS')).toBe(true);
    expect(['a', 'b', 'c'].map(key => repository.has(key))).toEqual([true, true, false]);
    // A kept key is still updated when full, and the stored list never grows past the cap.
    repository.set('a', { state: ProcessedDappRequestState.DONE, tx: { hash: 'HASH' } });
    expect(repository.get('a')).toEqual({ state: 'done', tx: { hash: 'HASH' } });
    expect(JSON.parse(store.getString('processed-dapp-requests') ?? '[]')).toHaveLength(2);
  });

  it.each([
    ['done', { state: ProcessedDappRequestState.DONE }],
    ['in progress', { state: ProcessedDappRequestState.IN_PROGRESS }],
    ['pending with a hash', { state: ProcessedDappRequestState.PENDING, tx: { hash: 'HASH' } }],
    ['failed with a hash', { state: ProcessedDappRequestState.FAILED, tx: { hash: 'HASH' } }],
    ['failed', { state: ProcessedDappRequestState.FAILED, error: { code: 'TRANSACTION_FAILED', message: 'failed' } }],
  ])('refuses a %s record when full', (_, record) => {
    const repository = new StorageProcessedDappRequestRepository(new MemoryKeyValueStore(), Date.now, 60_000, 1);

    repository.set('a', DONE);
    expect(() => repository.set('b', record)).toThrow('Too many requests in Adena in the last 2 days. Try again later.');
  });

  it('pushes out the oldest entry when evicting, under its own storage key', () => {
    const store = new MemoryKeyValueStore();
    const approvals = new StorageProcessedDappRequestRepository(store, Date.now, 60_000, 2);
    const rejections = new StorageProcessedDappRequestRepository(store, Date.now, 60_000, 2, StorageKey.PROCESSED_DAPP_REJECTIONS, ProcessedOverflow.EVICT_OLDEST);

    approvals.set('kept', DONE);
    ['a', 'b', 'c'].forEach(key => rejections.set(key, DONE));
    // An update of a kept key never pushes another out.
    rejections.set('b', DONE);
    expect(['a', 'b', 'c'].map(key => rejections.has(key))).toEqual([false, true, true]);
    expect(JSON.parse(store.getString(StorageKey.PROCESSED_DAPP_REJECTIONS) ?? '[]')).toHaveLength(2);
    expect([approvals.has('kept'), approvals.has('b'), rejections.has('kept')]).toEqual([true, false, false]);
  });

  it('makes room once older keys are past their retention', () => {
    let now = 1_000;
    const repository = new StorageProcessedDappRequestRepository(new MemoryKeyValueStore(), () => now, 100, 1);

    repository.set('a', DONE);
    now += 100 + PROCESSED_REQUEST_CLOCK_SKEW_MS;
    repository.set('b', DONE);
    expect([repository.has('a'), repository.has('b')]).toEqual([false, true]);
  });

  it('never moves an entry back in time when the clock is corrected backwards', () => {
    let now = 10_000;
    const repository = new StorageProcessedDappRequestRepository(new MemoryKeyValueStore(), () => now, 100);

    repository.set('a', { state: ProcessedDappRequestState.IN_PROGRESS });
    now = 5_000;
    repository.set('a', DONE);
    now = 9_999 + 100 + PROCESSED_REQUEST_CLOCK_SKEW_MS;
    expect(repository.has('a')).toBe(true);
  });

  it('keeps a key through its request deadline plus the skew allowance, even when written by a clock set back', () => {
    let now = 1_000;
    const repository = new StorageProcessedDappRequestRepository(new MemoryKeyValueStore(), () => now, 100);
    const deadline = 1_000 + 100 + 50;

    repository.set('a', { ...DONE, expiresAt: deadline });
    // A later update without the deadline keeps it.
    repository.set('a', DONE);
    now = deadline + PROCESSED_REQUEST_CLOCK_SKEW_MS;
    expect(repository.get('a')).toEqual({ state: 'done', expiresAt: deadline });
    now += 1;
    expect(repository.has('a')).toBe(false);
  });

  it('bounds how long a far-off deadline keeps a key', () => {
    let now = 1_000;
    const repository = new StorageProcessedDappRequestRepository(new MemoryKeyValueStore(), () => now, 100);

    repository.set('a', { ...DONE, expiresAt: Number.MAX_SAFE_INTEGER });
    now = 1_000 + 100 + 2 * PROCESSED_REQUEST_CLOCK_SKEW_MS;
    expect(repository.has('a')).toBe(true);
    now += 1;
    expect(repository.has('a')).toBe(false);
  });

  it('keeps a key written while the clock was ahead once the clock is back', () => {
    let now = 1_000;
    const store = new MemoryKeyValueStore();
    const repository = new StorageProcessedDappRequestRepository(store, () => now, 100);

    repository.set('a', DONE);
    // Set ahead past the TTL and another key written: 'a' must survive the rewrite.
    now = 1_000 + 100 + PROCESSED_REQUEST_CLOCK_SKEW_MS - 1;
    repository.set('b', DONE);
    now = 1_050;
    expect(repository.has('a')).toBe(true);
  });

  it('removes a key for every instance on the same store', () => {
    const store = new MemoryKeyValueStore();

    ['a', 'b'].forEach(key => new StorageProcessedDappRequestRepository(store).set(key, DONE));
    new StorageProcessedDappRequestRepository(store).remove('a');
    expect(['a', 'b'].map(key => new StorageProcessedDappRequestRepository(store).has(key))).toEqual([false, true]);
  });

  it('ignores corrupted storage', () => {
    const store = new MemoryKeyValueStore();

    store.setString('processed-dapp-requests', '{"not":"a list"}');
    expect(new StorageProcessedDappRequestRepository(store).has('a')).toBe(false);
  });
});

describe('MemoryProcessedDappRequestRepository', () => {
  it('remembers keys', () => {
    const repository = new MemoryProcessedDappRequestRepository();

    repository.set('a', DONE);
    expect(repository.get('a')).toEqual(DONE);
    repository.remove('a');
    expect(repository.has('a')).toBe(false);
  });
});
