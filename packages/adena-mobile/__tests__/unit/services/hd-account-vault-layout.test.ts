import { toBase64 } from '@cosmjs/encoding';

import { AppErrorCode, isAppError, PasswordChangeUnconfirmedError, VaultWriteUnconfirmedError } from '../../../src/core/errors';
import { KeyringRecord, KeyringType } from '../../../src/crypto/keyring';
import { isKeyAccount } from '../../../src/domain/account';
import { VaultContent } from '../../../src/migration/vault-migrations';
import { SecureKey } from '../../../src/security/secure-keys';
import { VaultService } from '../../../src/services/vault.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { createFakeLedger, createFakeLedgerTransport, FAKE_DEVICE } from '../../helpers/fake-ledger';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';
const NEW_WALLET_PASSWORD = 'quiet meadow trumpet 7';
const OTHER_MNEMONIC = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const PRIVATE_KEY = '1'.repeat(64);

type Env = ReturnType<typeof createTestContainer>;

// HD index and public key per key account, in list order.
const layoutOf = (env: Env): [string, number, string][] =>
  env.container.accountService.getKeyAccounts().map(account => [account.keyringId, account.hdIndex, account.publicKey]);

const indexesOf = (env: Env): number[] => env.container.accountService.getKeyAccounts().map(account => account.hdIndex);

const vaultOf = (env: Env): VaultService => (env.container.walletService as unknown as { vaultService: VaultService }).vaultService;

const VAULT_KEYS: string[] = [SecureKey.VAULT, SecureKey.VAULT_STAGING];

// Rewrites the phrase records as an older version left them: indexes not tracked, and `hdIndexes` replaced when given.
const asOlderVault = (env: Env, hdIndexes: Record<string, number[] | undefined> = {}): Promise<VaultContent> =>
  (vaultOf(env) as unknown as { updateWithSessionKey: (update: (content: VaultContent) => VaultContent) => Promise<VaultContent> })
    .updateWithSessionKey(content => ({
      ...content,
      keyrings: content.keyrings.map((keyring): KeyringRecord => {
        if (keyring.type !== KeyringType.HD_WALLET) {
          return keyring;
        }

        const { hdIndexesTracked: _tracked, hdIndexes: recorded, ...rest } = keyring;
        const older = keyring.id in hdIndexes ? hdIndexes[keyring.id] : recorded;

        return older ? { ...rest, hdIndexes: older } : rest;
      }),
    }));

// Runs `before` ahead of every vault write; a throw fails that write. Other Keychain items are untouched.
const onVaultWrite = (env: Env, before: () => void) => {
  const setItem = env.secureStore.setItem.bind(env.secureStore);

  return jest.spyOn(env.secureStore, 'setItem').mockImplementation(async (key, ...rest) => {
    if (VAULT_KEYS.includes(key)) {
      before();
    }

    return setItem(key, ...rest);
  });
};

const failVaultWrites = (env: Env) => onVaultWrite(env, () => {
  throw new Error('keychain write failed');
});

// The app starts again with general storage (MMKV) gone and the Keychain vault left, e.g. an iOS reinstall.
const reinstall = async (env: Env, password: string): Promise<Env> => {
  const next = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: new MemoryKeyValueStore() } });

  expect(await next.container.walletService.getStatus()).toBe('locked');
  await next.container.walletService.unlock(password);
  return next;
};

// The app starts again on the same device with the account list as it was left.
const relaunch = async (env: Env, password: string): Promise<Env> => {
  const next = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } });

  await next.container.walletService.unlock(password);
  return next;
};

const accountAt = (env: Env, hdIndex: number, keyringId?: string) =>
  env.container.accountService.getKeyAccounts().find(account => account.hdIndex === hdIndex && (!keyringId || account.keyringId === keyringId))!;

const backUpAndRestore = async (source: Env): Promise<Env> => {
  await source.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
  const fileName = [...source.cloudBackupStore.files.keys()][0];
  const target = createTestContainer({ cloudBackup: { files: source.cloudBackupStore.files } });
  const content = await target.container.cloudBackupService.openBackup(fileName, BACKUP_PASSWORD);

  await target.container.cloudBackupService.restoreWallet(content, NEW_WALLET_PASSWORD);
  return target;
};

describe('HD account layout survives a lost account list', () => {
  describe('accounts added after import', () => {
    it('rebuilds accounts added from the add-wallet sheet', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      const before = layoutOf(env);

      expect(indexesOf(env)).toEqual([0, 1, 2]);
      expect(layoutOf(await reinstall(env, TEST_PASSWORD))).toEqual(before);
    });

    it('rebuilds an account added into the gap of a sparse import', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [2, 7] });

      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      const before = layoutOf(env);

      expect(indexesOf(env)).toEqual([2, 7, 0]);
      expect(layoutOf(await reinstall(env, TEST_PASSWORD))).toEqual(before);
    });

    it('rebuilds accounts added to a second phrase, next to a private key', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const second = await env.container.walletService.addMnemonicKeyring(OTHER_MNEMONIC);

      await env.container.walletService.importPrivateKey(PRIVATE_KEY);
      await env.container.accountService.createAccount(second.keyringId, KeyringType.HD_WALLET);
      const before = layoutOf(env);
      const after = layoutOf(await reinstall(env, TEST_PASSWORD));

      expect(after).toHaveLength(before.length);
      expect(new Set(after.map(entry => entry.join(':')))).toEqual(new Set(before.map(entry => entry.join(':'))));
    });

    it('still rebuilds after several reinstalls and further changes', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [1] });
      const once = await reinstall(env, TEST_PASSWORD);

      await once.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      const twice = await reinstall(once, TEST_PASSWORD);

      expect(indexesOf(twice)).toEqual([1, 0]);
    });
  });

  describe('removed accounts', () => {
    it('keeps a removed account removed', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1, 2] });
      await env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD);
      const before = layoutOf(env);

      expect(indexesOf(env)).toEqual([0, 2]);
      expect(layoutOf(await reinstall(env, TEST_PASSWORD))).toEqual(before);
    });

    it('does not bring back index 0 once it was removed', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      await env.container.walletService.removeAccount(first.id, TEST_PASSWORD);

      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([1]);
    });

    it('drops a removed keyring and keeps the other keyrings as they were', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 3] });
      const second = await env.container.walletService.addMnemonicKeyring(OTHER_MNEMONIC);

      await env.container.walletService.removeAccount(second.id, TEST_PASSWORD);
      const after = await reinstall(env, TEST_PASSWORD);

      expect(after.container.accountService.getKeyAccounts().map(account => account.keyringId)).not.toContain(second.keyringId);
      expect(indexesOf(after)).toEqual([0, 3]);
    });

    it('keeps the account when the vault cannot be updated', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const failing = failVaultWrites(env);

      await expect(env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD)).rejects.toThrow('keychain write failed');
      failing.mockRestore();
      expect(indexesOf(env)).toEqual([0, 1]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });

    it('keeps the account when the wallet locks during the password check', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const vault = vaultOf(env);
      const verify = vault.verifyPassword.bind(vault);
      const locking = jest.spyOn(vault, 'verifyPassword').mockImplementation(async (password) => {
        await verify(password);
        env.container.walletService.lock();
      });
      const error = await catchError(() => env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD));

      locking.mockRestore();
      expect(isAppError(error, AppErrorCode.WALLET_LOCKED)).toBe(true);
      expect(indexesOf(env)).toEqual([0, 1]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });

    it('matches the list when an add and a removal are issued together', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const removing = env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD);
      const adding = env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);

      await Promise.all([removing, adding]);
      const before = layoutOf(env);

      // The removal runs first, so the add takes the freed index again.
      expect(indexesOf(env)).toEqual([0, 1]);
      expect(layoutOf(await reinstall(env, TEST_PASSWORD))).toEqual(before);
    });

    it('finishes a removal stopped after the vault write on the next unlock', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1, 2] });
      // The list write never happens, as if the app stopped right after the vault dropped the index.
      const stopped = jest.spyOn(env.container.accountService, 'removeAccount').mockImplementationOnce(() => {
        throw new Error('stopped');
      });

      await expect(env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD)).rejects.toThrow('stopped');
      stopped.mockRestore();
      expect(indexesOf(env)).toEqual([0, 1, 2]);

      // The vault committed the removal, so the next unlock drops the account from the list too.
      env.container.walletService.lock();
      await env.container.walletService.unlock(TEST_PASSWORD);
      expect(indexesOf(env)).toEqual([0, 2]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 2]);
    });

    it('rejects a wrong password without changing the vault', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const error = await catchError(() => env.container.walletService.removeAccount(accountAt(env, 1).id, 'wrong password!'));

      expect(isAppError(error, AppErrorCode.INVALID_PASSWORD)).toBe(true);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });
  });

  describe('creating a wallet', () => {
    it('rebuilds every picked index after a stop part way through creating the wallet', async () => {
      const env = createTestContainer();
      const session = env.container.keyringSession;
      const derive = session.withKeyPair.bind(session);

      // Index 3 never derives, as if the app stopped after the vault was written.
      jest.spyOn(session, 'withKeyPair').mockImplementation((keyringId, hdIndex, use) => (hdIndex === 3 ? new Promise(() => undefined) : derive(keyringId, hdIndex, use)));
      void env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 3, 5] });

      for (let attempt = 0; attempt < 100 && !(await env.secureStore.hasItem(SecureKey.VAULT)); attempt++) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      await new Promise(resolve => setTimeout(resolve, 20));

      const relaunched = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } });

      await relaunched.container.walletService.unlock(TEST_PASSWORD);
      expect(indexesOf(relaunched)).toEqual([0, 3, 5]);
      expect(indexesOf(await reinstall(relaunched, TEST_PASSWORD))).toEqual([0, 3, 5]);
    });
  });

  describe('adding fails closed', () => {
    it('adds no account when the vault cannot be updated', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

      const failing = failVaultWrites(env);

      await expect(env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET)).rejects.toThrow('keychain write failed');
      failing.mockRestore();

      expect(indexesOf(env)).toEqual([0]);
      // The next add takes the same index again.
      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });

    it('lists the account on the next unlock when the wallet locks while the vault is written', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const locking = onVaultWrite(env, () => env.container.walletService.lock());
      const error = await catchError(() => env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET));

      locking.mockRestore();
      expect(isAppError(error, AppErrorCode.WALLET_LOCKED)).toBe(true);
      expect(indexesOf(env)).toEqual([0]);

      // The vault committed the index, so the next unlock lists it, as a rebuild from the vault would.
      await env.container.walletService.unlock(TEST_PASSWORD);
      expect(indexesOf(env)).toEqual([0, 1]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });

    it('keeps a rename made while the vault is written', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const renaming = onVaultWrite(env, () => env.container.accountService.renameAccount(first.id, 'Main'));

      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      renaming.mockRestore();

      expect(env.container.accountService.getKeyAccounts().map(account => [account.hdIndex, account.name])).toEqual([[0, 'Main'], [1, 'Account 2']]);
    });
  });

  describe('cloud restore', () => {
    it.each([[[3]], [[2, 7]], [[5, 0, 9]]])('rebuilds the restored indexes %j', async (hdIndexes) => {
      const source = createTestContainer();

      await source.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes });
      const target = await backUpAndRestore(source);
      const restored = layoutOf(target);

      expect(restored.map(([, hdIndex]) => hdIndex)).toEqual(hdIndexes);
      expect(layoutOf(await reinstall(target, NEW_WALLET_PASSWORD))).toEqual(restored);
    });

    it('rebuilds every restored keyring, and keeps later changes', async () => {
      const source = createTestContainer();

      await source.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [4] });
      const second = await source.container.walletService.addMnemonicKeyring(OTHER_MNEMONIC);

      await source.container.accountService.createAccount(second.keyringId, KeyringType.HD_WALLET);
      await source.container.walletService.importPrivateKey(PRIVATE_KEY);
      const target = await backUpAndRestore(source);
      const restored = layoutOf(target);

      expect(new Set(restored.map(entry => entry.join(':')))).toEqual(new Set(layoutOf(source).map(entry => entry.join(':'))));
      expect(new Set(layoutOf(await reinstall(target, NEW_WALLET_PASSWORD)).map(entry => entry.join(':')))).toEqual(new Set(restored.map(entry => entry.join(':'))));

      // After the restore, a removal still sticks.
      const removed = accountAt(target, 4);

      await target.container.walletService.removeAccount(removed.id, NEW_WALLET_PASSWORD);
      const after = await reinstall(target, NEW_WALLET_PASSWORD);

      expect(after.container.accountService.getKeyAccounts().some(account => account.publicKey === removed.publicKey)).toBe(false);
    });

    it('restores a partial pick with only the picked keyrings', async () => {
      const source = createTestContainer();
      const first = await source.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [6] });

      await source.container.walletService.addMnemonicKeyring(OTHER_MNEMONIC);
      await source.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
      const fileName = [...source.cloudBackupStore.files.keys()][0];
      const target = createTestContainer({ cloudBackup: { files: source.cloudBackupStore.files } });
      const content = await target.container.cloudBackupService.openBackup(fileName, BACKUP_PASSWORD);

      await target.container.cloudBackupService.restoreWallet(content, NEW_WALLET_PASSWORD, { keyringIds: [first.keyringId] });
      expect(indexesOf(await reinstall(target, NEW_WALLET_PASSWORD))).toEqual([6]);
    });
  });

  describe('vaults written before the layout was kept', () => {
    it('records the current list on the next unlock, so a later loss rebuilds it', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0] });

      await asOlderVault(env);
      // Accounts an older version added to the list only.
      await env.container.accountService.runExclusive(async () => {
        await env.container.accountService.appendAccount(first.keyringId, KeyringType.HD_WALLET, undefined, { hdIndex: 1 });
        await env.container.accountService.appendAccount(first.keyringId, KeyringType.HD_WALLET, undefined, { hdIndex: 4 });
      });
      env.container.walletService.lock();
      await env.container.walletService.unlock(TEST_PASSWORD);

      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1, 4]);
    });

    it('still unlocks when recording the list fails, and records it on a later unlock', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

      await asOlderVault(env, { [first.keyringId]: undefined });
      await env.container.accountService.runExclusive(() => env.container.accountService.appendAccount(first.keyringId, KeyringType.HD_WALLET, undefined, { hdIndex: 1 }));
      env.container.walletService.lock();
      const failing = failVaultWrites(env);

      await env.container.walletService.unlock(TEST_PASSWORD);
      expect(await env.container.walletService.getStatus()).toBe('unlocked');
      expect(failing).toHaveBeenCalled();
      failing.mockRestore();

      env.container.walletService.lock();
      await env.container.walletService.unlock(TEST_PASSWORD);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });

    it('rejects the unlock when the wallet locks while the list is recorded', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

      await asOlderVault(env, { [first.keyringId]: undefined });
      await env.container.accountService.runExclusive(() => env.container.accountService.appendAccount(first.keyringId, KeyringType.HD_WALLET, undefined, { hdIndex: 1 }));
      env.container.walletService.lock();
      const locking = onVaultWrite(env, () => env.container.walletService.lock());
      const error = await catchError(() => env.container.walletService.unlock(TEST_PASSWORD));

      locking.mockRestore();
      expect(isAppError(error, AppErrorCode.WALLET_LOCKED)).toBe(true);
      expect(await env.container.walletService.getStatus()).toBe('locked');
      expect(env.container.keyringSession.isUnlocked()).toBe(false);

      await env.container.walletService.unlock(TEST_PASSWORD);
      expect(await env.container.walletService.getStatus()).toBe('unlocked');
    });

    it('records the list as it is, so an account an older version removed stays removed', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 3, 5] });
      await asOlderVault(env);
      // An older version removed index 5 from the list only.
      env.container.accountService.removeAccount(accountAt(env, 5).id);
      env.container.walletService.lock();
      await env.container.walletService.unlock(TEST_PASSWORD);

      expect(indexesOf(env)).toEqual([0, 3]);
      expect(indexesOf(await relaunch(env, TEST_PASSWORD))).toEqual([0, 3]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 3]);
    });

    it('records exactly the restored indexes of a vault an older version restored', async () => {
      const source = createTestContainer();

      await source.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [3] });
      await source.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
      const target = createTestContainer({ cloudBackup: { files: source.cloudBackupStore.files } });
      const vault = vaultOf(target);
      const create = vault.create.bind(vault);
      // Older versions wrote the restored keyrings without HD indexes.
      const olderVersion = jest.spyOn(vault, 'create').mockImplementation((keyrings, password) => create(keyrings.map(({ ...keyring }) => {
        delete (keyring as { hdIndexes?: number[] }).hdIndexes;
        delete (keyring as { hdIndexesTracked?: boolean }).hdIndexesTracked;
        return keyring;
      }), password));
      const content = await target.container.cloudBackupService.openBackup([...source.cloudBackupStore.files.keys()][0], BACKUP_PASSWORD);

      await target.container.cloudBackupService.restoreWallet(content, NEW_WALLET_PASSWORD);
      olderVersion.mockRestore();
      target.container.walletService.lock();
      await target.container.walletService.unlock(NEW_WALLET_PASSWORD);

      expect(indexesOf(await reinstall(target, NEW_WALLET_PASSWORD))).toEqual([3]);
    });

    it('keeps the valid indexes of a recorded list that holds an invalid one', async () => {
      const env = createTestContainer();
      const vault = vaultOf(env);

      await vault.create([{ id: 'hd', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1, hdIndexes: [0, -1, 5, 5, 2 ** 31] }], TEST_PASSWORD);
      await env.container.walletService.unlock(TEST_PASSWORD);

      expect(indexesOf(env)).toEqual([0, 5]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 5]);
    });

    it('does not write the vault on unlock when nothing changed', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      await env.container.walletService.addMnemonicKeyring(OTHER_MNEMONIC);
      await env.container.walletService.importPrivateKey(PRIVATE_KEY);
      env.container.walletService.lock();
      // The first unlock may re-save the vault format; the second must not write.
      await env.container.walletService.unlock(TEST_PASSWORD);
      env.container.walletService.lock();
      let writes = 0;
      const counting = onVaultWrite(env, () => {
        writes += 1;
      });

      await env.container.walletService.unlock(TEST_PASSWORD);
      counting.mockRestore();
      expect(writes).toBe(0);
    });

    it('rebuilds index 0 for a phrase keyring with no recorded layout', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const second = await env.container.walletService.addMnemonicKeyring(OTHER_MNEMONIC);

      await asOlderVault(env, { [first.keyringId]: undefined, [second.keyringId]: undefined });
      const after = await reinstall(env, TEST_PASSWORD);

      expect(indexesOf(after)).toEqual([0, 0]);
      expect(after.container.accountService.getAccounts().every(isKeyAccount)).toBe(true);
    });
  });

  describe('a change stopped after its vault write', () => {
    // Every account list write fails from the vault write on, as if the app stopped right after the vault was written.
    const stopAfterVaultWrite = (env: Env) => {
      let vaultWritten = false;
      const vaultWrite = onVaultWrite(env, () => {
        vaultWritten = true;
      });
      const setString = env.keyValueStore.setString.bind(env.keyValueStore);
      const listWrite = jest.spyOn(env.keyValueStore, 'setString').mockImplementation((key, value) => {
        if (vaultWritten) {
          throw new Error('stopped');
        }

        setString(key, value);
      });

      return () => {
        vaultWrite.mockRestore();
        listWrite.mockRestore();
      };
    };

    const changes = [
      ['add', [0, 1, 2], (env: Env, keyringId: string) => env.container.accountService.createAccount(keyringId, KeyringType.HD_WALLET)],
      ['removal', [0], (env: Env) => env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD)],
    ] as const;

    it.each(changes)('reopens an interrupted %s to the same layout with the list kept or lost', async (_label, expected, change) => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const resume = stopAfterVaultWrite(env);

      await expect(change(env, first.keyringId)).rejects.toThrow('stopped');
      resume();
      expect(indexesOf(env)).toEqual([0, 1]);

      // Both reopen straight from the stopped state, without an unlock in between.
      const kept = await relaunch(env, TEST_PASSWORD);
      const lost = await reinstall(env, TEST_PASSWORD);

      expect(indexesOf(kept)).toEqual(expected);
      expect(layoutOf(kept)).toEqual(layoutOf(lost));
      // Settled: the next unlock and a later loss keep it.
      expect(layoutOf(await relaunch(kept, TEST_PASSWORD))).toEqual(layoutOf(kept));
      expect(layoutOf(await reinstall(kept, TEST_PASSWORD))).toEqual(layoutOf(kept));
    });

    it('drops an account whose removal is finished on unlock and moves the selection off it', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const removed = accountAt(env, 1);

      env.container.accountService.selectAccount(removed.id);
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.walletService.removeAccount(removed.id, TEST_PASSWORD)).rejects.toThrow('stopped');
      resume();
      const kept = await relaunch(env, TEST_PASSWORD);

      expect(kept.container.accountService.getKeyAccounts().map(account => account.id)).not.toContain(removed.id);
      expect(kept.container.accountService.getCurrentAccount()?.id).toBe(accountAt(kept, 0).id);
    });

    it.each(changes)('backs up the committed layout after an interrupted %s, before the next unlock', async (_label, expected, change) => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const resume = stopAfterVaultWrite(env);

      await expect(change(env, first.keyringId)).rejects.toThrow('stopped');
      resume();
      const restored = await backUpAndRestore(env);
      const rebuilt = await reinstall(env, TEST_PASSWORD);
      const pairs = (target: Env) => layoutOf(target).map(([, hdIndex, publicKey]) => [hdIndex, publicKey]);

      expect(indexesOf(restored)).toEqual(expected);
      expect(pairs(restored)).toEqual(pairs(rebuilt));
      // The backup also caught this session's list up.
      expect(indexesOf(env)).toEqual(expected);
    });

    it('keeps a committed sibling when the only listed account is removed before the next unlock', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

      await env.container.walletService.importPrivateKey(PRIVATE_KEY);
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET)).rejects.toThrow('stopped');
      resume();
      // Read from a fresh account list, so this session's list stays as it was left.
      const committed = (await reinstall(env, TEST_PASSWORD)).container.accountService.getKeyAccounts().find(account => account.hdIndex === 1)!;

      // Same session, no unlock in between: index 1 is committed in the vault but not listed.
      expect(indexesOf(env)).toEqual([0, 0]);
      await env.container.walletService.removeAccount(first.id, TEST_PASSWORD);

      const phrase = (target: Env) => target.container.accountService.getKeyAccounts().filter(account => account.keyringId === first.keyringId).map(account => [account.hdIndex, account.publicKey]);

      expect(phrase(env)).toEqual([[1, committed.publicKey]]);
      expect(phrase(await relaunch(env, TEST_PASSWORD))).toEqual([[1, committed.publicKey]]);
      expect(phrase(await reinstall(env, TEST_PASSWORD))).toEqual([[1, committed.publicKey]]);
    });

    it('finishes a committed removal before removing a sibling in the same session', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1, 2] });
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD)).rejects.toThrow('stopped');
      resume();
      await env.container.walletService.removeAccount(accountAt(env, 2).id, TEST_PASSWORD);

      expect(indexesOf(env)).toEqual([0]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0]);
    });

    it('removes the phrase when its last committed account goes, with the stale sibling dropped first', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });

      await env.container.walletService.importPrivateKey(PRIVATE_KEY);
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.walletService.removeAccount(accountAt(env, 1, first.keyringId).id, TEST_PASSWORD)).rejects.toThrow('stopped');
      resume();
      await env.container.walletService.removeAccount(accountAt(env, 0, first.keyringId).id, TEST_PASSWORD);

      const keyringIds = (target: Env) => target.container.accountService.getKeyAccounts().map(account => account.keyringId);

      expect(keyringIds(env)).not.toContain(first.keyringId);
      expect(keyringIds(await reinstall(env, TEST_PASSWORD))).not.toContain(first.keyringId);
    });

    it.each([
      ['private key', (phraseId: string, importedId: string) => [importedId, phraseId]],
      ['phrase', (phraseId: string, importedId: string) => [phraseId, importedId]],
    ])('refuses to remove the last usable signer after an interrupted %s removal', async (_label, order) => {
      const env = createTestContainer();
      const phrase = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const imported = await env.container.walletService.importPrivateKey(PRIVATE_KEY);
      const [removedId, keptId] = order(phrase.id, imported.id);
      const kept = env.container.accountService.getKeyAccounts().find(account => account.id === keptId)!;
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.walletService.removeAccount(removedId, TEST_PASSWORD)).rejects.toThrow('stopped');
      resume();
      await expect(env.container.walletService.removeAccount(keptId, TEST_PASSWORD)).rejects.toThrow('The last account cannot be removed');

      expect(env.container.accountService.getKeyAccounts().map(account => account.id)).toEqual([keptId]);
      expect((await vaultOf(env).open(TEST_PASSWORD)).keyrings.map(keyring => keyring.id)).toEqual([kept.keyringId]);
    });

    it('finishes an interrupted keyring removal on retry, and still checks the password', async () => {
      const env = createTestContainer();
      const phrase = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const imported = await env.container.walletService.importPrivateKey(PRIVATE_KEY);
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.walletService.removeAccount(imported.id, TEST_PASSWORD)).rejects.toThrow('stopped');
      resume();
      const error = await catchError(() => env.container.walletService.removeAccount(imported.id, 'wrong password!'));

      expect(isAppError(error, AppErrorCode.INVALID_PASSWORD)).toBe(true);
      expect(env.container.accountService.getKeyAccounts().map(account => account.id)).toEqual([phrase.id]);
    });

    it('treats removing an account whose removal was committed as done, and still checks the password', async () => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const removed = accountAt(env, 1);
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.walletService.removeAccount(removed.id, TEST_PASSWORD)).rejects.toThrow('stopped');
      resume();
      const error = await catchError(() => env.container.walletService.removeAccount(removed.id, 'wrong password!'));

      expect(isAppError(error, AppErrorCode.INVALID_PASSWORD)).toBe(true);
      // The committed layout holds only index 0, so it is the last account and stays, with the list kept or lost.
      await expect(env.container.walletService.removeAccount(accountAt(env, 0).id, TEST_PASSWORD)).rejects.toThrow('The last account cannot be removed');
      expect(indexesOf(env)).toEqual([0]);
      expect(layoutOf(await relaunch(env, TEST_PASSWORD))).toEqual(layoutOf(await reinstall(env, TEST_PASSWORD)));
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0]);
    });

    it('rejects the unlock when the wallet locks while an interrupted add is listed', async () => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const resume = stopAfterVaultWrite(env);

      await expect(env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET)).rejects.toThrow('stopped');
      resume();
      const next = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: env.keyValueStore } });
      const session = next.container.keyringSession;
      const derive = session.withKeyPair.bind(session);
      const locking = jest.spyOn(session, 'withKeyPair').mockImplementation(async (keyringId, hdIndex, use) => {
        const result = await derive(keyringId, hdIndex, use);

        if (hdIndex === 1) {
          next.container.walletService.lock();
        }

        return result;
      });
      const error = await catchError(() => next.container.walletService.unlock(TEST_PASSWORD));

      locking.mockRestore();
      expect(isAppError(error, AppErrorCode.WALLET_LOCKED)).toBe(true);
      expect(indexesOf(next)).toEqual([0]);

      await next.container.walletService.unlock(TEST_PASSWORD);
      expect(indexesOf(next)).toEqual([0, 1]);
    });
  });

  describe('vault writes after a password change or with an unknown outcome', () => {
    const CHANGED_PASSWORD = 'another sturdy passphrase 42';

    // Fails the nth vault item write with an error.
    const failNthVaultWrite = (env: Env, nth: number) => {
      let writes = 0;

      return onVaultWrite(env, () => {
        if (++writes === nth) {
          throw new Error('keychain write failed');
        }
      });
    };

    // The next vault item write reports an error after landing (or not), and vault reads fail until healed.
    const unconfirmedVaultWrite = (env: Env, landed: boolean): { heal: () => void } => {
      const setItem = env.secureStore.setItem.bind(env.secureStore);
      const getItem = env.secureStore.getItem.bind(env.secureStore);
      let broken = false;

      jest.spyOn(env.secureStore, 'setItem').mockImplementation(async (key, ...rest) => {
        if (VAULT_KEYS.includes(key) && !broken) {
          if (landed) {
            await setItem(key, ...rest);
          }

          broken = true;
          throw new Error('keychain write failed');
        }

        return setItem(key, ...rest);
      });
      jest.spyOn(env.secureStore, 'getItem').mockImplementation(key => (broken && VAULT_KEYS.includes(key) ? Promise.reject(new Error('keychain locked')) : getItem(key)));

      return { heal: () => jest.restoreAllMocks() };
    };

    // Which password opens the stored vault on a fresh launch with the same Keychain.
    const opensAfterRestart = async (env: Env): Promise<string[]> => {
      const opens: string[] = [];

      for (const password of [TEST_PASSWORD, CHANGED_PASSWORD]) {
        const relaunched = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: new MemoryKeyValueStore() } });

        if ((await catchError(() => relaunched.container.walletService.unlock(password))) === undefined) {
          opens.push(password);
        }
      }

      return opens;
    };

    it.each([
      ['stored', undefined],
      ['stored but its second copy failed', 2],
    ] as const)('writes HD indexes under the new password once the change is %s', async (_label, failing) => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const spy = failing ? failNthVaultWrite(env, failing) : undefined;

      await env.container.walletService.changePassword(TEST_PASSWORD, CHANGED_PASSWORD);
      spy?.mockRestore();
      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      await env.container.walletService.removeAccount(accountAt(env, 1).id, CHANGED_PASSWORD);

      expect(await opensAfterRestart(env)).toEqual([CHANGED_PASSWORD]);
      expect(indexesOf(await reinstall(env, CHANGED_PASSWORD))).toEqual([0, 2]);
    });

    it.each([
      [true, CHANGED_PASSWORD],
      [false, TEST_PASSWORD],
    ])('writes HD indexes with the key of the stored vault after an unconfirmed change (landed: %s)', async (landed, opens) => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const { heal } = unconfirmedVaultWrite(env, landed);
      const error = await catchError(() => env.container.walletService.changePassword(TEST_PASSWORD, CHANGED_PASSWORD));

      heal();
      expect(error).toBeInstanceOf(PasswordChangeUnconfirmedError);
      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);

      expect(await opensAfterRestart(env)).toEqual([opens]);
      expect(indexesOf(await reinstall(env, opens))).toEqual([0, 1]);
    });

    it.each([true, false])('adds no account when its vault write is unconfirmed, and the next add still works (landed: %s)', async (landed) => {
      const env = createTestContainer();
      const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const { heal } = unconfirmedVaultWrite(env, landed);
      const error = await catchError(() => env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET));

      heal();
      expect(error).toBeInstanceOf(VaultWriteUnconfirmedError);
      expect(indexesOf(env)).toEqual([0]);

      await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
      expect(indexesOf(env)).toEqual([0, 1]);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual([0, 1]);
    });

    it.each([true, false])('follows the stored vault after a removal write with an unknown outcome (landed: %s)', async (landed) => {
      const env = createTestContainer();

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 1] });
      const { heal } = unconfirmedVaultWrite(env, landed);
      const error = await catchError(() => env.container.walletService.removeAccount(accountAt(env, 1).id, TEST_PASSWORD));

      heal();
      expect(error).toBeInstanceOf(VaultWriteUnconfirmedError);
      expect(indexesOf(env)).toEqual([0, 1]);

      // Whatever the vault holds is the outcome, with the list kept or lost.
      const expected = landed ? [0] : [0, 1];

      env.container.walletService.lock();
      await env.container.walletService.unlock(TEST_PASSWORD);
      expect(indexesOf(env)).toEqual(expected);
      expect(indexesOf(await reinstall(env, TEST_PASSWORD))).toEqual(expected);
    });
  });

  describe('Ledger keyrings next to phrase keyrings', () => {
    // A phrase wallet (OTHER_MNEMONIC) at [3, 0] and a Ledger keyring (TEST_MNEMONIC on the device) at [0, 1, 4].
    const setup = async () => {
      const ledger = createFakeLedger();
      const env = createTestContainer({ ledgerTransport: createFakeLedgerTransport(ledger).factory });
      const hd = await env.container.walletService.createWallet({ mnemonic: OTHER_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [3] });

      await env.container.accountService.createAccount(hd.keyringId, KeyringType.HD_WALLET);
      const ledgerAccounts = await Promise.all([0, 1, 4].map(async hdIndex => ({ hdIndex, publicKey: toBase64((await ledger.keyPairAt(hdIndex)).publicKey) })));
      const added = await env.container.walletService.addLedgerAccounts({ accounts: ledgerAccounts, deviceId: FAKE_DEVICE.id }, { select: false });

      return { env, hd, ledgerAccounts, added };
    };

    const typedLayoutOf = (env: Env): [string, number, string][] =>
      env.container.accountService.getKeyAccounts().map(account => [account.keyringType, account.hdIndex, account.publicKey]);

    const recordsOf = async (env: Env) => (await vaultOf(env).open(TEST_PASSWORD)).keyrings;

    it('rebuilds both, keeping Ledger indexes out of the phrase record', async () => {
      const { env, hd, ledgerAccounts } = await setup();
      const before = typedLayoutOf(env);
      const after = await reinstall(env, TEST_PASSWORD);

      expect(typedLayoutOf(after)).toEqual(before);
      expect(await recordsOf(after)).toEqual([
        expect.objectContaining({ id: hd.keyringId, type: KeyringType.HD_WALLET, hdIndexes: [3, 0] }),
        expect.objectContaining({ type: KeyringType.LEDGER, accounts: ledgerAccounts }),
      ]);
    });

    it('removes one of several Ledger accounts without touching the HD indexes or the Ledger record', async () => {
      const { env, ledgerAccounts, added } = await setup();
      const updates = jest.spyOn(vaultOf(env), 'updateHdIndexes');
      const recordsBefore = await recordsOf(env);

      await env.container.walletService.removeAccount(added[1].id, TEST_PASSWORD);
      const updateCount = updates.mock.calls.length;

      updates.mockRestore();
      expect(updateCount).toBe(0);
      expect(env.container.accountService.getKeyAccounts().map(account => account.id)).not.toContain(added[1].id);
      expect(await recordsOf(env)).toEqual(recordsBefore);
      expect((await recordsOf(env))[1]).toMatchObject({ type: KeyringType.LEDGER, accounts: ledgerAccounts });
    });

    it('removes a phrase account without dropping any Ledger account', async () => {
      const { env, hd, ledgerAccounts } = await setup();

      await env.container.walletService.removeAccount(accountAt(env, 3, hd.keyringId).id, TEST_PASSWORD);
      const after = await reinstall(env, TEST_PASSWORD);

      expect(typedLayoutOf(after).map(([type, hdIndex]) => [type, hdIndex])).toEqual([['HD_WALLET', 0], ['LEDGER', 0], ['LEDGER', 1], ['LEDGER', 4]]);
      expect((await recordsOf(after))[1]).toMatchObject({ type: KeyringType.LEDGER, accounts: ledgerAccounts });
    });

    it('records only phrase indexes on unlock and leaves the Ledger record as it was', async () => {
      const { env, hd } = await setup();
      const ledgerBefore = (await recordsOf(env))[1];
      const vault = vaultOf(env);

      // A vault written before the indexes were kept: the phrase record holds only the import pick.
      await asOlderVault(env, { [hd.keyringId]: [3] });
      env.container.walletService.lock();
      const updates = jest.spyOn(vault, 'updateHdIndexes');

      await env.container.walletService.unlock(TEST_PASSWORD);
      const updated = updates.mock.calls.map(([map]) => [...map.keys()]);

      updates.mockRestore();
      expect(updated).toEqual([[hd.keyringId]]);
      expect(await recordsOf(env)).toEqual([
        expect.objectContaining({ id: hd.keyringId, hdIndexes: [3, 0], hdIndexesTracked: true }),
        ledgerBefore,
      ]);
    });
  });
});
