// @vitest-environment node
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { ChromeSessionStorage } from '@common/storage/chrome-session-storage';
import { StorageManager } from '@common/storage/storage-manager';
import { WalletRepository } from '@repositories/wallet';

import { WalletService } from './wallet';

// The password is encrypted by the background worker, which is not here.
vi.mock('@common/utils/crypto-utils', () => ({
  clearInMemoryKey: async (): Promise<void> => undefined,
  encryptPassword: async (password: string): Promise<object> => ({ encryptedKey: 'key', encryptedPassword: password }),
  decryptPassword: async (_iv: string, password: string): Promise<string> => password,
}));

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const BACKUPS = ['ADENA_DATA_1700000000000', 'ADENA_DATA_1750000000000'];

describe('migration backups outside a reset', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let walletService: WalletService;

  const seed = (version: number, data: object): void => {
    areas.local.set('ADENA_DATA', JSON.stringify({ version, data }));
    BACKUPS.forEach(key => areas.local.set(key, 'copy'));
  };

  const backups = (): string[] => [...areas.local.keys()].filter(key => /^ADENA_DATA_\d+$/.test(key));

  beforeEach(() => {
    areas = installFakeChrome();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const local = new StorageManager(new ChromeLocalStorage());
    const session = new StorageManager(new ChromeSessionStorage());
    walletService = new WalletService(new WalletRepository(local, session));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeFakeChrome();
  });

  it('keeps them on a password change and a lock', async () => {
    seed(30, {});
    await walletService.createWallet({ mnemonic: MNEMONIC, password: 'Test-password-1!' });

    await expect(walletService.changePassword('Test-password-1!', 'Another-password-2!')).resolves.toBe(true);
    await walletService.lockWallet();

    expect(backups()).toEqual(BACKUPS);
    // Argon2id runs several times.
  }, 30_000);

  // The wallet's own removals only: a full reset also empties the networks, which the app fills again.
  it('adds nothing that fails the migrations of an old profile', async () => {
    seed(29, {
      NETWORKS: [],
      CURRENT_CHAIN_ID: '',
      CURRENT_NETWORK_ID: '',
      SERIALIZED: 'vault',
      CURRENT_ACCOUNT_ID: '',
      ESTABLISH_SITES: {},
      ESTABLISH_ATOMONE_SITES: '',
      ADDRESS_BOOK: '',
      ACCOUNT_TOKEN_METAINFOS: {},
      ACCOUNT_GRC721_COLLECTIONS: {},
      ACCOUNT_GRC721_PINNED_PACKAGES: {},
      KDF_SALT: '',
      SESSIONS: {},
    });

    await walletService.clear();
    await walletService.createWallet({ mnemonic: MNEMONIC, password: 'Test-password-1!' });

    await expect(walletService.equalsPassword('Test-password-1!')).resolves.toBe(true);
    expect(JSON.parse(areas.local.get('ADENA_DATA') as string).version).toBe(30);
    expect(backups()).toEqual([]);
  }, 30_000);

  it('keeps them on a failed unlock and a failed migration', async () => {
    seed(17, { SERIALIZED: 'vault' });

    await expect(walletService.equalsPassword('wrong')).resolves.toBe(false);

    // The failed migration added one of its own.
    expect(backups()).toEqual([...BACKUPS, expect.any(String)]);
  });
});
