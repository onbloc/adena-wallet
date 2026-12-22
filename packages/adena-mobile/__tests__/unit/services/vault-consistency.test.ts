import { AppError, isAppError, VaultWriteUnconfirmedError } from '../../../src/core/errors';
import { KeyringRecord, KeyringType } from '../../../src/crypto/keyring';
import { SecurePasswordAttemptRepository } from '../../../src/repositories/password-attempt.repository';
import { SecureVaultRepository } from '../../../src/repositories/vault.repository';
import { MemorySecureStore } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
import { ScryptXChaChaVaultCipher } from '../../../src/security/vault-cipher';
import { KeyringSession } from '../../../src/services/keyring-session';
import { FREE_PASSWORD_ATTEMPTS, PasswordAttemptLimiter } from '../../../src/services/password-attempt-limiter';
import { VaultService } from '../../../src/services/vault.service';

const PASSWORD = 'correct horse battery';
const LOW_COST = { N: 2 ** 10, r: 8, p: 1 };
const pk = (id: string, fill: string): KeyringRecord => ({ id, type: KeyringType.PRIVATE_KEY, privateKey: fill.repeat(64), createdAt: 1 });

const setup = (settings = LOW_COST) => {
  const secureStore = new MemorySecureStore();
  const repository = new SecureVaultRepository(secureStore);
  const attempts = new SecurePasswordAttemptRepository(secureStore);
  const limiter = new PasswordAttemptLimiter(attempts, { elapsedMs: () => 1_000_000, bootId: () => 'boot' });

  return { secureStore, repository, attempts, limiter, service: new VaultService(repository, new ScryptXChaChaVaultCipher(settings), limiter) };
};

describe('PasswordAttemptLimiter under overlapping checks', () => {
  it('records every failure of a concurrent batch and locks the attempt after the free ones', async () => {
    const { limiter, attempts } = setup();
    const wrong = async (): Promise<never> => {
      await new Promise(resolve => setTimeout(resolve, 1));
      throw new AppError('INVALID_PASSWORD');
    };
    const results = await Promise.allSettled(Array.from({ length: FREE_PASSWORD_ATTEMPTS + 2 }, () => limiter.run(wrong)));
    const codes = results.map(result => (result.status === 'rejected' && isAppError(result.reason) ? result.reason.code : 'ok'));

    expect(codes.slice(0, FREE_PASSWORD_ATTEMPTS + 1)).toEqual(Array(FREE_PASSWORD_ATTEMPTS + 1).fill('INVALID_PASSWORD'));
    expect(codes[FREE_PASSWORD_ATTEMPTS + 1]).toBe('PASSWORD_ATTEMPTS_EXCEEDED');
    expect((await attempts.get()).failures).toBe(FREE_PASSWORD_ATTEMPTS + 1);
  });
});

describe('VaultService consistency', () => {
  it('keeps every keyring when additions overlap', async () => {
    const { service } = setup();

    await service.create([pk('a', '1')], PASSWORD);
    await Promise.all([service.addKeyring(pk('b', '2'), PASSWORD), service.addKeyring(pk('c', '3'), PASSWORD)]);

    expect((await service.open(PASSWORD)).keyrings.map(keyring => keyring.id)).toEqual(['a', 'b', 'c']);
  });

  it('rejects a keyring whose secret is already in the vault', async () => {
    const { service } = setup();
    const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

    await service.create([{ id: 'hd', type: KeyringType.HD_WALLET, mnemonic: phrase, createdAt: 1 }, pk('a', 'a')], PASSWORD);

    await expect(service.addKeyring({ id: 'hd2', type: KeyringType.HD_WALLET, mnemonic: `  ${phrase.toUpperCase()} `, createdAt: 2 }, PASSWORD))
      .rejects.toMatchObject({ code: 'WALLET_ALREADY_EXISTS' });
    await expect(service.addKeyring(pk('b', 'A'), PASSWORD)).rejects.toMatchObject({ code: 'WALLET_ALREADY_EXISTS' });
    expect((await service.open(PASSWORD)).keyrings.map(keyring => keyring.id)).toEqual(['hd', 'a']);
  });

  it('still unlocks when re-encrypting with newer settings fails', async () => {
    const weak = setup({ N: 2 ** 9, r: 8, p: 1 });

    await weak.service.create([pk('a', '1')], PASSWORD);
    const service = new VaultService(weak.repository, new ScryptXChaChaVaultCipher(LOW_COST), weak.limiter);
    const before = await weak.secureStore.getItem(SecureKey.VAULT);

    jest.spyOn(weak.repository, 'write').mockRejectedValueOnce(new Error('keychain write failed'));
    await expect(service.open(PASSWORD)).resolves.toMatchObject({ keyrings: [expect.objectContaining({ id: 'a' })] });
    expect(await weak.secureStore.getItem(SecureKey.VAULT)).toBe(before);

    await service.open(PASSWORD);
    expect(await weak.secureStore.getItem(SecureKey.VAULT)).not.toBe(before);
  });
});

describe('VaultService session key after an unconfirmed write', () => {
  const NEXT = 'another sturdy passphrase 42';
  // A vault in an older format, opened with newer settings, so a password check would re-save it.
  const olderFormat = async () => {
    const weak = setup({ N: 2 ** 9, r: 8, p: 1 });

    await weak.service.create([pk('a', '1')], PASSWORD);
    return { ...weak, service: new VaultService(weak.repository, new ScryptXChaChaVaultCipher(LOW_COST), weak.limiter) };
  };

  // Unlocked, but the unlock could not re-save: the session has a key and the vault keeps the older format.
  const unlockedOlderFormat = async () => {
    const vault = await olderFormat();

    jest.spyOn(vault.repository, 'write').mockRejectedValueOnce(new Error('keychain write failed'));
    await vault.service.open(PASSWORD);
    jest.restoreAllMocks();
    return vault;
  };

  it('writes the vault once for a password change whose check finds an older format', async () => {
    const { service, repository } = await unlockedOlderFormat();
    const write = jest.spyOn(repository, 'write');

    await service.changePassword(PASSWORD, NEXT);
    expect(write).toHaveBeenCalledTimes(1);
    write.mockRestore();

    await service.addKeyringWithSessionKey(pk('b', '2'));
    expect((await service.open(NEXT)).keyrings.map(keyring => keyring.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['landed', true, NEXT],
    ['did not land', false, PASSWORD],
  ] as const)('keeps a session key that opens the vault when an unconfirmed password change %s', async (_name, lands, opens) => {
    const { service, repository } = await unlockedOlderFormat();
    const write = repository.write.bind(repository);

    jest.spyOn(repository, 'write').mockImplementationOnce(async (record) => {
      if (lands) {
        await write(record);
      }

      throw new VaultWriteUnconfirmedError();
    });
    await expect(service.changePassword(PASSWORD, NEXT)).rejects.toBeInstanceOf(VaultWriteUnconfirmedError);
    jest.restoreAllMocks();

    await service.addKeyringWithSessionKey(pk('b', '2'));
    expect((await service.open(opens)).keyrings.map(keyring => keyring.id)).toEqual(['a', 'b']);
  });

  it('keeps the key that opens the vault across consecutive unconfirmed writes', async () => {
    const { service, repository } = await unlockedOlderFormat();
    const write = repository.write.bind(repository);

    // The first write lands, the second does not; neither can be confirmed.
    jest.spyOn(repository, 'write')
      .mockImplementationOnce(async (record) => {
        await write(record);
        throw new VaultWriteUnconfirmedError();
      })
      .mockImplementationOnce(async () => {
        throw new VaultWriteUnconfirmedError();
      });
    await expect(service.changePassword(PASSWORD, NEXT)).rejects.toBeInstanceOf(VaultWriteUnconfirmedError);
    jest.restoreAllMocks();

    expect(service.hasSessionKey()).toBe(true);
    await service.addKeyringWithSessionKey(pk('b', '2'));
    expect((await service.open(NEXT)).keyrings.map(keyring => keyring.id)).toEqual(['a', 'b']);
  });

  it.each([
    ['verifyPassword', (service: VaultService) => service.verifyPassword(PASSWORD)],
    ['verifyPasswordRevision', (service: VaultService) => service.verifyPasswordRevision(PASSWORD)],
    ['verifyEscrowedPassword', (service: VaultService) => service.verifyEscrowedPassword(PASSWORD)],
  ])('never writes the vault from %s, even when it is in an older format', async (_name, check) => {
    const { service, repository, secureStore } = await olderFormat();
    const before = await secureStore.getItem(SecureKey.VAULT);
    const write = jest.spyOn(repository, 'write');

    await check(service);
    expect(write).not.toHaveBeenCalled();
    expect(await secureStore.getItem(SecureKey.VAULT)).toBe(before);

    // The locked unlock paths still re-save it.
    await service.open(PASSWORD);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('caches no key for a password change made after the lock', async () => {
    const { service } = setup();

    await service.create([pk('a', '1')], PASSWORD);
    service.forgetSessionKey();
    await service.changePassword(PASSWORD, NEXT);

    expect(service.hasSessionKey()).toBe(false);
    await service.open(NEXT);
  });

  it('follows a password change with the session key while unlocked', async () => {
    const { service } = setup();

    await service.create([pk('a', '1')], PASSWORD);
    await service.changePassword(PASSWORD, NEXT);
    await service.addKeyringWithSessionKey(pk('b', '2'));

    expect((await service.open(NEXT)).keyrings.map(keyring => keyring.id)).toEqual(['a', 'b']);
  });

  it('caches no key when a locked backup read re-saves an older format', async () => {
    const { service, repository } = await olderFormat();

    service.forgetSessionKey();
    const write = jest.spyOn(repository, 'write');

    await service.open(PASSWORD, { refreshOnly: true });
    expect(write).toHaveBeenCalledTimes(1);
    expect(service.hasSessionKey()).toBe(false);
  });

  // An unconfirmed write that landed: a key kept for it would open the vault.
  const landUnconfirmed = (repository: SecureVaultRepository, before: () => void = () => undefined) => {
    const write = repository.write.bind(repository);

    jest.spyOn(repository, 'write').mockImplementationOnce(async (record) => {
      before();
      await write(record);
      throw new VaultWriteUnconfirmedError();
    });
  };

  it('keeps no key of an unconfirmed password change made after the lock', async () => {
    const { service, repository } = setup();

    await service.create([pk('a', '1')], PASSWORD);
    service.forgetSessionKey();
    landUnconfirmed(repository);
    await expect(service.changePassword(PASSWORD, NEXT)).rejects.toBeInstanceOf(VaultWriteUnconfirmedError);

    await expect(service.addKeyringWithSessionKey(pk('b', '2'))).rejects.toMatchObject({ code: 'WALLET_LOCKED' });
    expect(service.hasSessionKey()).toBe(false);
  });

  it('keeps no key of an unconfirmed write that a lock overtook', async () => {
    const { service, repository } = setup();

    landUnconfirmed(repository, () => service.forgetSessionKey());
    await expect(service.create([pk('a', '1')], PASSWORD)).rejects.toBeInstanceOf(VaultWriteUnconfirmedError);

    await expect(service.addKeyringWithSessionKey(pk('b', '2'))).rejects.toMatchObject({ code: 'WALLET_LOCKED' });
    expect(service.hasSessionKey()).toBe(false);
  });

  it('caches no key for a password change still queued when the lock lands', async () => {
    const { service } = setup();

    await service.create([pk('a', '1')], PASSWORD);
    const checking = service.verifyPassword(PASSWORD);
    const changing = service.changePassword(PASSWORD, NEXT);

    service.forgetSessionKey();
    await Promise.all([checking, changing]);
    expect(service.hasSessionKey()).toBe(false);
    await service.open(NEXT);
  });

  it('caches no key from a check, whether it was called before or after a lock', async () => {
    const { service } = setup();

    await service.create([pk('a', '1')], PASSWORD);
    // Called before the lock; the queued check starts only after it.
    const checking = service.verifyPassword(PASSWORD);

    service.forgetSessionKey();
    await checking;
    expect(service.hasSessionKey()).toBe(false);

    await service.verifyPassword(PASSWORD);
    expect(service.hasSessionKey()).toBe(false);

    // Unlocking still caches it, and a later check keeps it usable.
    await service.open(PASSWORD);
    await service.verifyPassword(PASSWORD);
    await service.addKeyringWithSessionKey(pk('b', '2'));
  });
});

describe('KeyringSession.remove', () => {
  it('wipes the keyring so it can no longer sign', async () => {
    const session = new KeyringSession();

    session.open([pk('a', '1'), pk('b', '2')]);
    session.remove('a');

    await expect(session.withKeyPair('a', 0, async () => 'signed')).rejects.toMatchObject({ code: 'WALLET_NOT_FOUND' });
    await expect(session.withKeyPair('b', 0, async () => 'signed')).resolves.toBe('signed');
    expect(() => session.remove('missing')).not.toThrow();
  });

  it('advances the epoch on every close', () => {
    const session = new KeyringSession();
    const before = session.epoch;

    session.open([]);
    session.close();
    expect(session.epoch).toBeGreaterThan(before);
  });
});
