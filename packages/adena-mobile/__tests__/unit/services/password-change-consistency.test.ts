import { isAppError, PasswordChangeUnconfirmedError, PasswordNotChangedError } from '../../../src/core/errors';
import { StoragePreferenceRepository } from '../../../src/repositories/preference.repository';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
import { VaultService } from '../../../src/services/vault.service';
import { PASSWORD_CHANGE_UNCONFIRMED_MESSAGE } from '../../../src/services/wallet.service';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const NEXT_PASSWORD = 'another sturdy passphrase 42';
const PRIVATE_KEY = '1'.repeat(64);

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async () => {
  const env = createTestContainer();

  await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  return { ...env, wallet: env.container.walletService, accounts: env.container.accountService };
};

type Env = Awaited<ReturnType<typeof setup>>;

describe('WalletService.changePassword when a vault write fails or the app is killed mid-write', () => {
  const VAULT_COPIES: SecureKey[] = [SecureKey.VAULT_STAGING, SecureKey.VAULT];

  // Fails the given vault item write of the change: an error, or a kill after the delete of delete-then-add.
  const failVaultWrite = (secureStore: MemorySecureStore, nth: number, how: 'error' | 'killed'): jest.SpyInstance => {
    const original = secureStore.setItem.bind(secureStore);
    let calls = 0;

    return jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value, options) => {
      if (VAULT_COPIES.includes(key) && ++calls === nth) {
        if (how === 'killed') {
          await secureStore.removeItem(key);
        }

        throw new Error('keychain write failed');
      }

      return original(key, value, options);
    });
  };

  // Which password opens the vault, in a fresh container on the same storage (an app restart).
  const opensAfterRestart = async (env: Env): Promise<string[]> => {
    const relaunched = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } }).container.walletService;
    const opens: string[] = [];

    for (const password of [TEST_PASSWORD, NEXT_PASSWORD]) {
      if ((await codeOf(() => relaunched.unlock(password))) === undefined) {
        opens.push(password);
        relaunched.lock();
      }
    }

    return opens;
  };

  it.each([
    [1, 'error', 'rejects', TEST_PASSWORD],
    [1, 'killed', 'rejects', TEST_PASSWORD],
    [2, 'error', 'resolves', NEXT_PASSWORD],
    [2, 'killed', 'resolves', NEXT_PASSWORD],
  ] as const)('reports what was stored when vault write %i fails (%s)', async (nth, how, outcome, opens) => {
    const env = await setup();
    const spy = failVaultWrite(env.secureStore, nth, how);
    const result = await env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD).then(() => 'resolves', () => 'rejects');

    spy.mockRestore();
    expect(result).toBe(outcome);
    // The running session and a restart agree with the reported outcome.
    env.wallet.lock();
    expect(await codeOf(() => env.wallet.unlock(opens))).toBeUndefined();
    env.wallet.lock();
    expect(await opensAfterRestart(env)).toEqual([opens]);
  });

  it('keeps writing with the session key after a change whose second copy failed', async () => {
    const env = await setup();
    const spy = failVaultWrite(env.secureStore, 2, 'error');

    await env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD);
    spy.mockRestore();
    // Adding a key uses the cached vault key, which must match the stored vault.
    const imported = await env.wallet.importPrivateKey(PRIVATE_KEY);

    env.wallet.lock();
    await env.wallet.unlock(NEXT_PASSWORD);
    expect(env.accounts.getAccounts().map(account => account.id)).toContain(imported.id);
  });

  it('replaces the copy still encrypted with the old password on the next unlock', async () => {
    const env = await setup();
    const before = await env.secureStore.getItem(SecureKey.VAULT);
    const spy = failVaultWrite(env.secureStore, 2, 'error');

    await env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD);
    spy.mockRestore();
    // The item the failed write did not reach still holds the old-password vault.
    expect(await env.secureStore.getItem(SecureKey.VAULT)).toBe(before);

    const relaunched = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } }).container.walletService;

    await relaunched.unlock(NEXT_PASSWORD);
    const copies = await Promise.all(VAULT_COPIES.map(async key => JSON.parse((await env.secureStore.getItem(key))!).record));

    expect(copies[0]).toEqual(copies[1]);
    expect(await env.secureStore.getItem(SecureKey.VAULT)).not.toBe(before);
  });

  it('marks a change that failed after removing the escrowed password, and only that one', async () => {
    const env = await setup();

    await env.wallet.enableBiometricUnlock(TEST_PASSWORD);
    expect(await catchError(() => env.wallet.changePassword('wrong password', NEXT_PASSWORD))).not.toBeInstanceOf(PasswordNotChangedError);
    expect(await env.wallet.isBiometricUnlockEnabled()).toBe(true);

    const spy = failVaultWrite(env.secureStore, 1, 'error');
    const error = await catchError(() => env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD));

    expect(error).toBeInstanceOf(PasswordNotChangedError);
    expect((error as Error).message).toBe('keychain write failed');
    expect((error as PasswordNotChangedError).biometricUnlockRemoved).toBe(true);
    spy.mockRestore();
    // Cleared before re-encrypting; the caller re-arms it with the password that still opens the vault.
    expect(await env.wallet.isBiometricUnlockEnabled()).toBe(false);
    await env.wallet.enableBiometricUnlock(TEST_PASSWORD);
    env.wallet.lock();
    await expect(env.wallet.unlockWithBiometrics({ title: 'Unlock' })).resolves.toBeUndefined();
  });

  describe('when the vault cannot be read back after a failed write', () => {
    // The first vault item write reports an error after landing (or not), and every later read fails until healed.
    const unconfirmed = (secureStore: MemorySecureStore, landed: boolean): { heal: () => void } => {
      const setItem = secureStore.setItem.bind(secureStore);
      const getItem = secureStore.getItem.bind(secureStore);
      let broken = false;
      let vaultWrites = 0;

      jest.spyOn(secureStore, 'setItem').mockImplementation(async (key, value, options) => {
        if (VAULT_COPIES.includes(key) && ++vaultWrites === 1) {
          if (landed) {
            await setItem(key, value, options);
          }

          broken = true;
          throw new Error('keychain write failed');
        }

        return setItem(key, value, options);
      });
      jest.spyOn(secureStore, 'getItem').mockImplementation(key => (broken && VAULT_COPIES.includes(key) ? Promise.reject(new Error('keychain locked')) : getItem(key)));

      return { heal: () => jest.restoreAllMocks() };
    };

    it.each([
      [true, NEXT_PASSWORD],
      [false, TEST_PASSWORD],
    ])('reports the change as unconfirmed (landed: %s) and keeps the session writing with the right key', async (landed, opens) => {
      const env = await setup();

      await env.wallet.enableBiometricUnlock(TEST_PASSWORD);
      const { heal } = unconfirmed(env.secureStore, landed);
      const error = await catchError(() => env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD));

      heal();
      expect(error).toBeInstanceOf(PasswordChangeUnconfirmedError);
      expect((error as PasswordChangeUnconfirmedError).biometricUnlockRemoved).toBe(true);
      expect((error as Error).message).toBe(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE);
      // The escrowed password is gone and the setting says so.
      expect(new StoragePreferenceRepository(env.keyValueStore).get().biometricUnlockEnabled).toBe(false);
      expect(await env.wallet.isBiometricUnlockEnabled()).toBe(false);

      // The unlocked session keeps working: the import picks whichever cached key opens the stored vault.
      const imported = await env.wallet.importPrivateKey(PRIVATE_KEY);

      env.wallet.lock();
      expect(await opensAfterRestart(env)).toEqual([opens]);
      await env.wallet.unlock(opens);
      expect(env.accounts.getAccounts().map(account => account.id)).toContain(imported.id);
    });
  });

  describe('repairing a stale copy on unlock', () => {
    // Leaves the item the change did not reach holding the old-password vault.
    const staleAfterChange = async (env: Env): Promise<void> => {
      const spy = failVaultWrite(env.secureStore, 2, 'error');

      await env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD);
      spy.mockRestore();
    };
    const copiesMatch = async (env: Env): Promise<boolean> => {
      const [a, b] = await Promise.all(VAULT_COPIES.map(async key => JSON.parse((await env.secureStore.getItem(key))!).record));

      return JSON.stringify(a) === JSON.stringify(b);
    };

    it('repairs it after a biometric unlock too', async () => {
      const env = await setup();

      await staleAfterChange(env);
      await env.wallet.enableBiometricUnlock(NEXT_PASSWORD);
      env.wallet.lock();
      expect(await copiesMatch(env)).toBe(false);
      await env.wallet.unlockWithBiometrics({ title: 'Unlock' });
      expect(await copiesMatch(env)).toBe(true);
    });

    it('still unlocks when the repair fails, and repairs on a later unlock', async () => {
      const env = await setup();

      await staleAfterChange(env);
      env.wallet.lock();
      const setItem = env.secureStore.setItem.bind(env.secureStore);
      const spy = jest.spyOn(env.secureStore, 'setItem').mockImplementation((key, value, options) => (
        VAULT_COPIES.includes(key) ? Promise.reject(new Error('keychain write failed')) : setItem(key, value, options)
      ));

      await expect(env.wallet.unlock(NEXT_PASSWORD)).resolves.toBeUndefined();
      spy.mockRestore();
      expect(await copiesMatch(env)).toBe(false);

      env.wallet.lock();
      await env.wallet.unlock(NEXT_PASSWORD);
      expect(await copiesMatch(env)).toBe(true);
    });
  });

  it('does not save the biometric credential when the wallet locks during its password check', async () => {
    const env = await setup();

    // Not the creation password shortcut: a lock happened since, so the check runs.
    env.wallet.lock();
    await env.wallet.unlock(TEST_PASSWORD);
    const getItem = env.secureStore.getItem.bind(env.secureStore);
    const save = jest.spyOn(env.secureStore, 'setItem');
    let locked = false;

    // The auto-lock lands while the password check reads the vault.
    jest.spyOn(env.secureStore, 'getItem').mockImplementation(async (key) => {
      if (!locked && VAULT_COPIES.includes(key)) {
        locked = true;
        env.wallet.lock();
      }

      return getItem(key);
    });

    expect(await codeOf(() => env.wallet.enableBiometricUnlock(TEST_PASSWORD))).toBe('WALLET_LOCKED');
    expect(save.mock.calls.map(([key]) => key)).not.toContain(SecureKey.BIOMETRIC_PASSWORD);
    expect(await env.secureStore.hasItem(SecureKey.BIOMETRIC_PASSWORD)).toBe(false);
  });

  it('does not check the password or cache its key when the wallet locks before the check', async () => {
    const env = await setup();

    env.wallet.lock();
    await env.wallet.unlock(TEST_PASSWORD);
    const getBiometryKind = env.secureStore.getBiometryKind.bind(env.secureStore);
    const check = jest.spyOn(VaultService.prototype, 'verifyPassword');

    jest.spyOn(env.secureStore, 'getBiometryKind').mockImplementation(async () => {
      env.wallet.lock();
      return getBiometryKind();
    });

    expect(await codeOf(() => env.wallet.enableBiometricUnlock(TEST_PASSWORD))).toBe('WALLET_LOCKED');
    expect(check).not.toHaveBeenCalled();
    expect(await env.secureStore.hasItem(SecureKey.BIOMETRIC_PASSWORD)).toBe(false);
  });

  it('reports whether it removed an enabled biometric credential', async () => {
    const env = await setup();

    await expect(env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD)).resolves.toEqual({ biometricUnlockRemoved: false });
    await env.wallet.enableBiometricUnlock(NEXT_PASSWORD);
    await expect(env.wallet.changePassword(NEXT_PASSWORD, TEST_PASSWORD)).resolves.toEqual({ biometricUnlockRemoved: true });

    const spy = failVaultWrite(env.secureStore, 1, 'error');
    const error = await catchError(() => env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD));

    spy.mockRestore();
    expect(error).toBeInstanceOf(PasswordNotChangedError);
    expect((error as PasswordNotChangedError).biometricUnlockRemoved).toBe(false);
  });

  describe('a lock while the unlock repairs the vault', () => {
    const staleAndLocked = async (): Promise<Env> => {
      const env = await setup();
      const spy = failVaultWrite(env.secureStore, 2, 'error');

      await env.wallet.enableBiometricUnlock(TEST_PASSWORD);
      await env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD);
      spy.mockRestore();
      await env.wallet.enableBiometricUnlock(NEXT_PASSWORD);
      env.wallet.lock();

      // The auto-lock lands while the repair writes the stale copy.
      const setItem = env.secureStore.setItem.bind(env.secureStore);

      jest.spyOn(env.secureStore, 'setItem').mockImplementation(async (key, value, options) => {
        if (VAULT_COPIES.includes(key)) {
          env.wallet.lock();
        }

        return setItem(key, value, options);
      });
      return env;
    };

    it.each([
      ['password', (env: Env) => env.wallet.unlock(NEXT_PASSWORD)],
      ['biometric', (env: Env) => env.wallet.unlockWithBiometrics({ title: 'Unlock' })],
    ])('rejects the %s unlock instead of reporting a session that is closed', async (_name, unlock) => {
      const env = await staleAndLocked();

      expect(await codeOf(() => unlock(env))).toBe('WALLET_LOCKED');
      jest.restoreAllMocks();
      expect(await env.wallet.getStatus()).toBe('locked');
    });
  });

  describe('a factory reset in another root while the unlock repairs the vault', () => {
    it.each([
      ['lands and then rejects', true],
      ['is rejected', false],
    ])('leaves no vault behind when the repair write %s', async (_name, lands) => {
      const env = await setup();
      const spy = failVaultWrite(env.secureStore, 2, 'error');

      await env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD);
      spy.mockRestore();
      env.wallet.lock();
      // Two roots of the same JS runtime share the wallet lock.
      const storage = { relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore }, sameRuntime: true };
      const unlocking = createTestContainer(storage).container;
      const resetting = createTestContainer(storage).container;
      const setItem = env.secureStore.setItem.bind(env.secureStore);
      let reset: Promise<void> | undefined;

      jest.spyOn(env.secureStore, 'setItem').mockImplementation(async (key, value, options) => {
        if (VAULT_COPIES.includes(key) && !reset) {
          reset = resetting.appResetService.resetAll();
          // Give the reset every chance to run before the repair write.
          await new Promise(resolve => setTimeout(resolve, 0));

          if (lands) {
            await setItem(key, value, options);
          }

          throw new Error('keychain write failed');
        }

        return setItem(key, value, options);
      });

      await unlocking.walletService.unlock(NEXT_PASSWORD).catch(() => undefined);
      await reset;
      jest.restoreAllMocks();

      expect(reset).toBeDefined();
      expect(await env.secureStore.hasItem(SecureKey.VAULT)).toBe(false);
      expect(await env.secureStore.hasItem(SecureKey.VAULT_STAGING)).toBe(false);
      expect(await resetting.walletService.getStatus()).toBe('empty');
    });
  });
});
