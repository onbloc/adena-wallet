import { isAppError, PasswordNotChangedError, VaultWriteUnconfirmedError } from '../../../src/core/errors';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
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
    ])('reports the change as unconfirmed (landed: %s) and fails closed on the session key', async (landed, opens) => {
      const env = await setup();
      const { heal } = unconfirmed(env.secureStore, landed);
      const error = await catchError(() => env.wallet.changePassword(TEST_PASSWORD, NEXT_PASSWORD));

      heal();
      expect(error).toBeInstanceOf(VaultWriteUnconfirmedError);
      expect((error as Error).message).toBe(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE);
      // The cached key may not match the stored vault, so an import asks for an unlock instead of writing with it.
      expect(await codeOf(() => env.wallet.importPrivateKey(PRIVATE_KEY))).toBe('WALLET_LOCKED');
      env.wallet.lock();
      expect(await opensAfterRestart(env)).toEqual([opens]);
      await env.wallet.unlock(opens);
      await expect(env.wallet.importPrivateKey(PRIVATE_KEY)).resolves.toBeDefined();
    });
  });
});
