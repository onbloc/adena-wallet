import { SecurePasswordAttemptRepository } from '../../../src/repositories/password-attempt.repository';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';

const EMPTY = { failures: 0, lockedAtElapsed: null, bootId: '' };

describe('SecurePasswordAttemptRepository', () => {
  let secureStore: MemorySecureStore;
  let repository: SecurePasswordAttemptRepository;

  beforeEach(() => {
    secureStore = new MemorySecureStore();
    repository = new SecurePasswordAttemptRepository(secureStore);
  });

  it('returns an empty state when nothing is stored', async () => {
    await expect(repository.get()).resolves.toEqual(EMPTY);
  });

  it('round-trips a saved state and clears it', async () => {
    await repository.save({ failures: 3, lockedAtElapsed: 1234, bootId: 'boot' });
    await expect(repository.get()).resolves.toEqual({ failures: 3, lockedAtElapsed: 1234, bootId: 'boot' });
    await repository.clear();
    await expect(secureStore.hasItem(SecureKey.PASSWORD_ATTEMPTS)).resolves.toBe(false);
    await expect(repository.get()).resolves.toEqual(EMPTY);
  });

  it('keeps the expired mark only when it is true', async () => {
    const state = { failures: 5, lockedAtElapsed: 5, bootId: 'b' };

    await repository.save({ ...state, expired: true });
    await expect(repository.get()).resolves.toEqual({ ...state, expired: true });
    await secureStore.setItem(SecureKey.PASSWORD_ATTEMPTS, JSON.stringify({ ...state, expired: 'yes' }));
    await expect(repository.get()).resolves.toStrictEqual(state);
  });

  it.each([
    ['empty string', ''],
    ['invalid JSON', '{nope'],
    ['JSON null', 'null'],
    ['empty object', '{}'],
  ])('falls back to empty for %s', async (_label, raw) => {
    await secureStore.setItem(SecureKey.PASSWORD_ATTEMPTS, raw);
    await expect(repository.get()).resolves.toEqual(EMPTY);
  });

  it.each([
    [{ failures: -2, lockedAtElapsed: 5, bootId: 'b' }, { failures: 0, lockedAtElapsed: 5, bootId: 'b' }],
    [{ failures: 1.5, lockedAtElapsed: 5, bootId: '' }, { failures: 0, lockedAtElapsed: 5, bootId: '' }],
    [{ failures: '4', lockedAtElapsed: '5', bootId: 'b' }, EMPTY],
    [{ failures: 7 }, { ...EMPTY, failures: 7 }],
    [{ failures: 7, lockedAtElapsed: 5 }, { ...EMPTY, failures: 7 }],
    // Written by a version that stored a wall-clock deadline.
    [{ failures: 7, lockedUntil: 1234 }, { ...EMPTY, failures: 7 }],
  ])('sanitizes %o', async (stored, expected) => {
    await secureStore.setItem(SecureKey.PASSWORD_ATTEMPTS, JSON.stringify(stored));
    await expect(repository.get()).resolves.toEqual(expected);
  });
});
