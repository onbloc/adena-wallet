import { VaultWriteUnconfirmedError } from '../../../src/core/errors';
import { SecureVaultRepository, VaultRecord } from '../../../src/repositories/vault.repository';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
import { SecureStore } from '../../../src/security/secure-store';

const record: VaultRecord = {
  contentVersion: 2,
  payload: {
    kdf: { name: 'scrypt', N: 1024, r: 8, p: 1, dkLen: 32, salt: 'c2FsdA==' },
    cipher: { name: 'xchacha20poly1305', nonce: 'bm9uY2U=' },
    ciphertext: 'Y3Q=',
  },
};

describe('SecureVaultRepository', () => {
  let secureStore: MemorySecureStore;
  let repository: SecureVaultRepository;

  beforeEach(() => {
    secureStore = new MemorySecureStore();
    repository = new SecureVaultRepository(secureStore);
  });

  it('reports absence and reads null when empty', async () => {
    await expect(repository.exists()).resolves.toBe(false);
    await expect(repository.read()).resolves.toBeNull();
  });

  it('round-trips a record and clears it', async () => {
    await repository.write(record);
    await expect(repository.exists()).resolves.toBe(true);
    await expect(repository.read()).resolves.toEqual(record);
    await repository.clear();
    await expect(repository.exists()).resolves.toBe(false);
  });

  it('treats an empty stored string as no vault', async () => {
    await secureStore.setItem(SecureKey.VAULT, '');
    await expect(repository.read()).resolves.toBeNull();
  });

  it('surfaces corrupt vault data instead of hiding it', async () => {
    await secureStore.setItem(SecureKey.VAULT, '{corrupt');
    await expect(repository.read()).rejects.toThrow(SyntaxError);
  });

  it('writes both copies so the replaced record survives in neither', async () => {
    const next = { ...record, contentVersion: 3 };

    await repository.write(record);
    await repository.write(next);

    for (const key of [SecureKey.VAULT, SecureKey.VAULT_STAGING]) {
      expect(JSON.parse((await secureStore.getItem(key))!).record).toEqual(next);
    }
  });

  it('keeps a complete copy when a write stops before the primary is replaced', async () => {
    const next = { ...record, contentVersion: 3 };

    await repository.write(record);
    const setItem = jest.spyOn(secureStore, 'setItem');

    setItem.mockImplementationOnce(async () => {
      throw new Error('killed while writing staging');
    });
    await expect(repository.write(next)).rejects.toThrow('killed');
    await secureStore.removeItem(SecureKey.VAULT_STAGING);
    await expect(repository.read()).resolves.toEqual(record);

    setItem.mockRestore();
    const original = secureStore.setItem.bind(secureStore);

    jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value) => {
      if (key === SecureKey.VAULT) {
        // Delete-then-add interrupted after the delete.
        await secureStore.removeItem(SecureKey.VAULT);
        throw new Error('killed while writing primary');
      }

      return original(key, value);
    });
    // The staging copy landed first, so the write is stored and reported as such.
    await expect(repository.write(next)).resolves.toBeUndefined();
    await expect(repository.read()).resolves.toEqual(next);
  });

  it('never replaces the only complete copy first, even when retries are interrupted', async () => {
    const versions = [3, 4, 5].map(contentVersion => ({ ...record, contentVersion }));
    const original = secureStore.setItem.bind(secureStore);
    // Delete-then-add interrupted after the delete on the given call of this write.
    const interruptAt = (call: number): void => {
      let calls = 0;

      jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value) => {
        calls += 1;

        if (calls === call) {
          await secureStore.removeItem(key);
          throw new Error('killed');
        }

        return original(key, value);
      });
    };

    await repository.write(record);
    interruptAt(2);
    await expect(repository.write(versions[0])).resolves.toBeUndefined();
    await expect(repository.read()).resolves.toEqual(versions[0]);

    interruptAt(1);
    await expect(repository.write(versions[1])).rejects.toThrow('killed');
    await expect(repository.read()).resolves.toEqual(versions[0]);

    interruptAt(2);
    await expect(repository.write(versions[2])).resolves.toBeUndefined();
    await expect(repository.read()).resolves.toEqual(versions[2]);
  });

  describe('reports exactly what was stored', () => {
    const next = { ...record, contentVersion: 3 };
    let original: SecureStore['setItem'];

    beforeEach(async () => {
      await repository.write(record);
      original = secureStore.setItem.bind(secureStore);
    });

    // `fail(call, key, value)` decides how the given setItem call of the next write fails, if at all.
    const failing = (fail: (call: number, key: SecureKey, value: string) => Promise<void> | null): void => {
      let calls = 0;

      jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value) => {
        calls += 1;
        return fail(calls, key, value) ?? original(key, value);
      });
    };

    it('resolves when only the second copy fails, and every later read returns the new record', async () => {
      failing(call => (call === 2 ? Promise.reject(new Error('keychain busy')) : null));
      await expect(repository.write(next)).resolves.toBeUndefined();
      await expect(repository.read()).resolves.toEqual(next);
      // A fresh repository on the same store, as after an app restart.
      await expect(new SecureVaultRepository(secureStore).read()).resolves.toEqual(next);
    });

    it('rejects when the first copy is not stored, and every later read returns the old record', async () => {
      failing(call => (call === 1 ? Promise.reject(new Error('keychain busy')) : null));
      await expect(repository.write(next)).rejects.toThrow('keychain busy');
      await expect(new SecureVaultRepository(secureStore).read()).resolves.toEqual(record);
    });

    it('resolves when the first copy was stored before its write reported an error', async () => {
      failing((call, key, value) => (call === 1 ? original(key, value).then(() => Promise.reject(new Error('late error'))) : null));
      await expect(repository.write(next)).resolves.toBeUndefined();
      await expect(new SecureVaultRepository(secureStore).read()).resolves.toEqual(next);
    });

    it.each([
      ['was not stored', false, record],
      ['was stored', true, next],
    ])('reports an unconfirmed write when the first copy failed, cannot be read back and %s', async (_name, landed, stored) => {
      failing((call, key, value) => (call === 1 ? (landed ? original(key, value) : Promise.resolve()).then(() => Promise.reject(new Error('keychain busy'))) : null));
      const getItem = jest.spyOn(secureStore, 'getItem');

      // The reads before the write succeed; the read-back after the failure does not.
      getItem.mockImplementation(async (key) => {
        if (getItem.mock.calls.length > 2) {
          throw new Error('keychain locked');
        }

        return MemorySecureStore.prototype.getItem.call(secureStore, key);
      });
      const error = await repository.write(next).catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(VaultWriteUnconfirmedError);
      expect((error as VaultWriteUnconfirmedError).cause).toEqual(new Error('keychain busy'));
      getItem.mockRestore();
      await expect(repository.read()).resolves.toEqual(stored);
    });

    it.each([1, 2])('matches the outcome when call %i is killed mid delete-then-add', async (call) => {
      failing((current, key) => (current === call ? secureStore.removeItem(key).then(() => Promise.reject(new Error('killed'))) : null));
      const result = await repository.write(next).then(() => 'stored', () => 'not stored');

      expect(result).toBe(call === 1 ? 'not stored' : 'stored');
      await expect(new SecureVaultRepository(secureStore).read()).resolves.toEqual(result === 'stored' ? next : record);
    });
  });

  describe('sync', () => {
    const next = { ...record, contentVersion: 3 };
    const recordsOf = async (): Promise<VaultRecord[]> => Promise.all(
      [SecureKey.VAULT_STAGING, SecureKey.VAULT].map(async key => JSON.parse((await secureStore.getItem(key))!).record),
    );

    it('replaces the copy a failed second write left with the newest record', async () => {
      await repository.write(record);
      const original = secureStore.setItem.bind(secureStore);
      let calls = 0;

      jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value) => {
        calls += 1;

        if (calls === 2) {
          throw new Error('keychain busy');
        }

        return original(key, value);
      });
      await repository.write(next);
      jest.restoreAllMocks();
      expect(await recordsOf()).toEqual([next, record]);

      await repository.sync();
      expect(await recordsOf()).toEqual([next, next]);
      await expect(repository.read()).resolves.toEqual(next);

      // The sequence continues from the synced copy.
      await repository.write(record);
      await expect(repository.read()).resolves.toEqual(record);
      expect(await recordsOf()).toEqual([record, record]);
    });

    // Staging holds the newest record, the primary a stale one.
    const stale = async (): Promise<void> => {
      await secureStore.setItem(SecureKey.VAULT, JSON.stringify({ seq: 1, record }));
      await secureStore.setItem(SecureKey.VAULT_STAGING, JSON.stringify({ seq: 2, record: next }));
    };
    // Runs `during` once, right before the given call of `method` on a vault item.
    const interleave = (method: 'getItem' | 'setItem', call: number, during: () => Promise<void>): void => {
      const original = (secureStore[method] as (...args: unknown[]) => Promise<unknown>).bind(secureStore);
      let calls = 0;

      jest.spyOn(secureStore, method).mockImplementation((async (...args: unknown[]) => {
        if (++calls === call) {
          await during();
        }

        return original(...args);
      }) as never);
    };
    const reset = (): Promise<void> => new SecureVaultRepository(secureStore).clear();

    it.each([
      ['before the re-check', 'getItem', 4],
      ['between the re-check and the copy', 'setItem', 1],
    ] as const)('does not bring back a vault another root reset %s', async (_name, method, call) => {
      await stale();
      interleave(method, call, async () => {
        jest.restoreAllMocks();
        await reset();
      });
      await repository.sync();
      jest.restoreAllMocks();

      expect(await secureStore.hasItem(SecureKey.VAULT)).toBe(false);
      expect(await secureStore.hasItem(SecureKey.VAULT_STAGING)).toBe(false);
    });

    it('leaves a newer write of another root alone', async () => {
      await stale();
      const newest = { ...record, contentVersion: 7 };

      interleave('getItem', 4, async () => {
        jest.restoreAllMocks();
        await new SecureVaultRepository(secureStore).write(newest);
      });
      await repository.sync();
      jest.restoreAllMocks();

      await expect(repository.read()).resolves.toEqual(newest);
      expect(await recordsOf()).toEqual([newest, newest]);
    });

    it('lets a reset remove a copy made between its two removals', async () => {
      await stale();
      const removeItem = secureStore.removeItem.bind(secureStore);
      let removals = 0;

      // The other root's sync copies the vault back right after the reset removed the primary.
      jest.spyOn(secureStore, 'removeItem').mockImplementation(async (key) => {
        await removeItem(key);

        if (++removals === 1) {
          await secureStore.setItem(SecureKey.VAULT, JSON.stringify({ seq: 3, record: next }));
        }
      });
      await repository.clear();
      jest.restoreAllMocks();

      expect(await secureStore.hasItem(SecureKey.VAULT)).toBe(false);
      expect(await secureStore.hasItem(SecureKey.VAULT_STAGING)).toBe(false);
    });

    it('leaves a copy another root committed after the newest one was read', async () => {
      await stale();
      const newest = { ...record, contentVersion: 7 };

      // Another root commits to the primary and its second write (to staging) fails; both items then stay stable.
      interleave('getItem', 3, async () => {
        await secureStore.setItem(SecureKey.VAULT, JSON.stringify({ seq: 3, record: newest }));
      });
      await repository.sync();
      jest.restoreAllMocks();

      await expect(repository.read()).resolves.toEqual(newest);
      expect(JSON.parse((await secureStore.getItem(SecureKey.VAULT))!).record).toEqual(newest);
    });

    it.each([SecureKey.VAULT, SecureKey.VAULT_STAGING])('rebuilds a missing %s copy from the surviving one', async (missing) => {
      await repository.write(record);
      await repository.write(next);
      // A replacement deleted the item and then failed to add it back.
      await secureStore.removeItem(missing);

      await repository.sync();
      expect(await recordsOf()).toEqual([next, next]);
      await expect(repository.read()).resolves.toEqual(next);

      await repository.write(record);
      expect(await recordsOf()).toEqual([record, record]);
    });

    it('rebuilds the second copy after an interrupted second-slot replacement', async () => {
      await repository.write(record);
      const setItem = secureStore.setItem.bind(secureStore);
      let calls = 0;

      // Delete-then-add: the second item is deleted, then adding the new value fails.
      jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value) => {
        if (++calls === 2) {
          await secureStore.removeItem(key);
          throw new Error('keychain add failed');
        }

        return setItem(key, value);
      });
      await repository.write(next);
      jest.restoreAllMocks();
      expect(await secureStore.hasItem(SecureKey.VAULT)).toBe(false);

      await repository.sync();
      expect(await recordsOf()).toEqual([next, next]);
    });

    it('leaves matching copies and an empty store alone', async () => {
      await repository.sync();
      expect(await secureStore.hasItem(SecureKey.VAULT)).toBe(false);
      expect(await secureStore.hasItem(SecureKey.VAULT_STAGING)).toBe(false);

      await repository.write(record);
      const setItem = jest.spyOn(secureStore, 'setItem');

      await repository.sync();
      expect(setItem).not.toHaveBeenCalled();
    });
  });

  it('continues the sequence from the newest copy', async () => {
    await secureStore.setItem(SecureKey.VAULT_STAGING, JSON.stringify({ seq: 7, record: { ...record, contentVersion: 9 } }));
    await secureStore.setItem(SecureKey.VAULT, JSON.stringify({ seq: 6, record }));
    await expect(repository.read()).resolves.toEqual({ ...record, contentVersion: 9 });

    await repository.write(record);
    // The older primary is replaced first (8), then the staging copy that was newest (9).
    expect(JSON.parse((await secureStore.getItem(SecureKey.VAULT))!).seq).toBe(8);
    expect(JSON.parse((await secureStore.getItem(SecureKey.VAULT_STAGING))!).seq).toBe(9);
  });

  it('clears both copies', async () => {
    await repository.write(record);
    await repository.clear();
    expect(await secureStore.hasItem(SecureKey.VAULT)).toBe(false);
    expect(await secureStore.hasItem(SecureKey.VAULT_STAGING)).toBe(false);
  });
});
