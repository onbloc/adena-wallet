import { StorageManager } from '@common/storage/storage-manager';
import type { Mock } from 'vitest';

import { WalletRepository } from './wallet';

describe('WalletRepository.getKdfSalt', () => {
  let mockGet: Mock;
  let mockSet: Mock;
  let mockRemove: Mock;
  let repository: WalletRepository;

  beforeEach(() => {
    mockGet = vi.fn();
    mockSet = vi.fn();
    mockRemove = vi.fn();
    const mockLocalStorage = {
      get: mockGet,
      set: mockSet,
      remove: mockRemove,
    } as unknown as StorageManager;
    const mockSessionStorage = {} as unknown as StorageManager;
    repository = new WalletRepository(mockLocalStorage, mockSessionStorage);
  });

  it('returns null when KDF_SALT is missing (empty string)', async () => {
    mockGet.mockResolvedValue('');
    expect(await repository.getKdfSalt()).toBeNull();
  });

  it('returns null when KDF_SALT is the literal "undefined" string', async () => {
    // Regression: StorageManager used to coerce undefined to "undefined".
    // base64-decoding "undefined" produces a 6-byte buffer which would
    // trip libsodium's 16-byte salt requirement.
    mockGet.mockResolvedValue('undefined');
    expect(await repository.getKdfSalt()).toBeNull();
  });

  it('returns null when the decoded salt is not exactly 16 bytes', async () => {
    const eightBytesB64 = Buffer.from(new Uint8Array(8)).toString('base64');
    mockGet.mockResolvedValue(eightBytesB64);
    expect(await repository.getKdfSalt()).toBeNull();
  });

  it('returns the Uint8Array when the salt is exactly 16 bytes', async () => {
    const salt = new Uint8Array(16);
    salt.fill(7);
    mockGet.mockResolvedValue(Buffer.from(salt).toString('base64'));

    const result = await repository.getKdfSalt();

    expect(result).not.toBeNull();
    expect(result?.length).toBe(16);
    expect(Array.from(result as Uint8Array)).toEqual(Array.from(salt));
  });
});

describe('WalletRepository.deleteKdfSalt', () => {
  it('removes the KDF_SALT key from local storage', async () => {
    const mockRemove = vi.fn();
    const mockLocalStorage = {
      get: vi.fn(),
      set: vi.fn(),
      remove: mockRemove,
    } as unknown as StorageManager;
    const repository = new WalletRepository(
      mockLocalStorage,
      {} as unknown as StorageManager,
    );

    await repository.deleteKdfSalt();

    expect(mockRemove).toHaveBeenCalledWith('KDF_SALT');
  });
});

describe('WalletRepository.createSerializedWallet', () => {
  it('stores the vault, its salt and its id in one write', async () => {
    const setMany = vi.fn();
    const repository = new WalletRepository(
      { setMany } as unknown as StorageManager,
      {} as unknown as StorageManager,
    );

    await repository.createSerializedWallet('vault', new Uint8Array(16), 'id');

    expect(setMany).toHaveBeenCalledTimes(1);
    expect(setMany).toHaveBeenCalledWith({
      SERIALIZED: 'vault',
      KDF_SALT: Buffer.from(new Uint8Array(16)).toString('base64'),
      WALLET_ID: 'id',
    });
  });
});
