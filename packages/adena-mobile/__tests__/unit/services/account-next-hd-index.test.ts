import { ripemd160, sha256 } from '@cosmjs/crypto';
import { fromBase64, toBase64, toBech32, toHex } from '@cosmjs/encoding';

import { isAppError } from '../../../src/core/errors';
import { deriveKeyPair } from '../../../src/crypto/key-pair';
import { KeyringType } from '../../../src/crypto/keyring';
import { mnemonicToSeed } from '../../../src/crypto/mnemonic';
import { StorageAccountRepository } from '../../../src/repositories/account.repository';
import { AccountService } from '../../../src/services/account.service';
import { KeyringSession } from '../../../src/services/keyring-session';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { catchError, createFakeRegistry, GNO_NETWORK } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const hdKey = async (index: number): Promise<{ privateKey: string; publicKey: string }> => {
  const keyPair = deriveKeyPair(await mnemonicToSeed(TEST_MNEMONIC), index);

  return { privateKey: toHex(keyPair.privateKey), publicKey: toBase64(keyPair.publicKey) };
};

// One phrase keyring plus single-key keyrings holding the phrase's own keys at the given indexes.
const setup = async (importedIndexes: number[]) => {
  const repository = new StorageAccountRepository(new MemoryKeyValueStore());
  const session = new KeyringSession();
  const { registry } = createFakeRegistry();
  const imported = await Promise.all(importedIndexes.map(hdKey));

  session.open([
    { id: 'hd', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1 },
    { id: 'hd-copy', type: KeyringType.HD_WALLET, mnemonic: TEST_MNEMONIC, createdAt: 1 },
    ...imported.map((key, position) => ({ id: `pk${importedIndexes[position]}`, type: KeyringType.PRIVATE_KEY, privateKey: key.privateKey, createdAt: 1 })),
  ]);

  return { service: new AccountService(repository, session, registry), session };
};

const publicKeys = (service: AccountService): string[] => service.getKeyAccounts().map(account => account.publicKey);

describe('AccountService.createAccount when a phrase key is already in the wallet', () => {
  it('skips an index whose key was imported on its own and keeps adding after it', async () => {
    const { service } = await setup([0]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, 'Account 2', { hdIndex: 1 });
    const imported = await service.createAccount('pk0', KeyringType.PRIVATE_KEY, 'Imported');

    const second = await service.createAccount('hd', KeyringType.HD_WALLET);
    const third = await service.createAccount('hd', KeyringType.HD_WALLET);

    expect([second.hdIndex, third.hdIndex]).toEqual([2, 3]);
    expect([second.publicKey, third.publicKey]).toEqual([(await hdKey(2)).publicKey, (await hdKey(3)).publicKey]);
    // The imported key stays as it was and no address is listed twice.
    expect(service.getAccount(imported.id)).toEqual(imported);
    expect(new Set(publicKeys(service)).size).toBe(service.getKeyAccounts().length);
  });

  it('skips several imported indexes, including ones between phrase accounts', async () => {
    const { service } = await setup([0, 2]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 1 });
    await service.createAccount('pk0', KeyringType.PRIVATE_KEY);
    await service.createAccount('pk2', KeyringType.PRIVATE_KEY);

    expect((await service.createAccount('hd', KeyringType.HD_WALLET)).hdIndex).toBe(3);
    expect((await service.createAccount('hd', KeyringType.HD_WALLET)).hdIndex).toBe(4);
  });

  it('uses the skipped index again once the imported account is removed', async () => {
    const { service } = await setup([0]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 1 });
    const imported = await service.createAccount('pk0', KeyringType.PRIVATE_KEY);

    expect((await service.createAccount('hd', KeyringType.HD_WALLET)).hdIndex).toBe(2);
    service.removeAccount(imported.id);
    expect((await service.createAccount('hd', KeyringType.HD_WALLET)).hdIndex).toBe(0);
  });

  it('skips the keys another keyring of the same phrase already holds', async () => {
    const { service } = await setup([]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 1 });
    await service.appendAccount('hd-copy', KeyringType.HD_WALLET, undefined, { hdIndex: 0 });

    const fromFirst = await service.createAccount('hd', KeyringType.HD_WALLET);
    const fromCopy = await service.createAccount('hd-copy', KeyringType.HD_WALLET);

    expect([fromFirst.hdIndex, fromCopy.hdIndex]).toEqual([2, 3]);
    expect(new Set(publicKeys(service)).size).toBe(4);
  });

  it('gives concurrent adds different indexes past the imported one', async () => {
    const { service } = await setup([0]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 1 });
    await service.createAccount('pk0', KeyringType.PRIVATE_KEY);

    const added = await Promise.all([service.createAccount('hd', KeyringType.HD_WALLET), service.createAccount('hd', KeyringType.HD_WALLET)]);

    expect(added.map(account => account.hdIndex).sort()).toEqual([2, 3]);
  });

  it('writes nothing when the wallet locks while skipping', async () => {
    const { service, session } = await setup([0]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 1 });
    await service.createAccount('pk0', KeyringType.PRIVATE_KEY);
    const before = service.getAccounts();
    const derive = session.withKeyPair.bind(session);
    let calls = 0;

    // The lock lands right after the imported index 0 was derived and before the next one.
    jest.spyOn(session, 'withKeyPair').mockImplementation(async (...args) => {
      const result = await derive(...args);

      if (++calls === 1) {
        session.close();
      }

      return result;
    });

    expect(isAppError(await catchError(() => service.createAccount('hd', KeyringType.HD_WALLET)), 'WALLET_LOCKED')).toBe(true);
    expect(service.getAccounts()).toEqual(before);
  });

  it('still takes over a view-only account at the next index instead of skipping it', async () => {
    const { service } = await setup([]);

    await service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 0 });
    const watch = await service.addWatchAccount(toBech32('g', ripemd160(sha256(fromBase64((await hdKey(1)).publicKey)))), GNO_NETWORK);

    const added = await service.createAccount('hd', KeyringType.HD_WALLET);

    expect(added.hdIndex).toBe(1);
    expect(service.getAccounts().some(account => account.id === watch.id)).toBe(false);
  });

  it('keeps refusing a requested index whose key is already in the wallet', async () => {
    const { service } = await setup([0]);

    await service.createAccount('pk0', KeyringType.PRIVATE_KEY);

    expect(isAppError(await catchError(() => service.appendAccount('hd', KeyringType.HD_WALLET, undefined, { hdIndex: 0 })), 'WALLET_ALREADY_EXISTS')).toBe(true);
  });
});

describe('Adding an account after the next phrase key was imported as a private key', () => {
  it('adds the following indexes instead of failing every time', async () => {
    const { container } = createTestContainer();
    const first = await container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [1] });
    const imported = await container.walletService.importPrivateKey((await hdKey(0)).privateKey, 'Imported');

    const second = await container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
    const third = await container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);

    expect([second.hdIndex, third.hdIndex]).toEqual([2, 3]);
    expect(container.accountService.getKeyAccounts().map(account => account.id)).toEqual([first.id, imported.id, second.id, third.id]);
  });
});

describe('Skipping an imported phrase key with the HD indexes kept in the vault', () => {
  const layout = (env: ReturnType<typeof createTestContainer>) =>
    env.container.accountService.getKeyAccounts().map(account => [account.keyringId, account.hdIndex, account.publicKey]);

  it('records the index that was added, never the skipped one, and rebuilds the same list', async () => {
    const env = createTestContainer();
    const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [1] });

    await env.container.walletService.importPrivateKey((await hdKey(0)).privateKey, 'Imported');
    const added = await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET);
    const before = layout(env);

    expect(added.hdIndex).toBe(2);

    const next = createTestContainer({ relaunch: { secureStore: env.secureStore, keyValueStore: new MemoryKeyValueStore() } });

    await next.container.walletService.unlock(TEST_PASSWORD);
    // A rebuild groups accounts by keyring, so compare without the list order.
    expect(layout(next)).toHaveLength(before.length);
    expect(new Set(layout(next).map(entry => entry.join(':')))).toEqual(new Set(before.map(entry => entry.join(':'))));
    expect(next.container.accountService.getKeyAccounts().some(account => account.keyringId === first.keyringId && account.hdIndex === 0)).toBe(false);
  });

  it('adds nothing when the vault write fails, then picks the same index on the next add', async () => {
    const env = createTestContainer();
    const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [1] });

    await env.container.walletService.importPrivateKey((await hdKey(0)).privateKey, 'Imported');
    const before = env.container.accountService.getAccounts();
    const setItem = env.secureStore.setItem.bind(env.secureStore);
    const failing = jest.spyOn(env.secureStore, 'setItem').mockRejectedValue(new Error('keychain write failed'));

    await expect(env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET)).rejects.toThrow('keychain write failed');
    failing.mockImplementation(setItem);
    expect(env.container.accountService.getAccounts()).toEqual(before);

    expect((await env.container.accountService.createAccount(first.keyringId, KeyringType.HD_WALLET)).hdIndex).toBe(2);
  });
});
