// @vitest-environment node
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { ChromeSessionStorage } from '@common/storage/chrome-session-storage';
import { StorageManager } from '@common/storage/storage-manager';
import {
  AddressBookUnreadableError,
  WalletAddressRepository,
  WalletRepository,
} from '@repositories/wallet';
import { decryptXChacha20, encryptXChacha20, generateKdfSalt } from 'adena-module';

import { WalletAddressBookService } from './wallet-address-book';

// The background encrypts the session password; a reversible stand-in is enough here.
vi.mock('@common/utils/crypto-utils', () => ({
  encryptPassword: async (password: string): Promise<object> => ({
    encryptedKey: 'iv',
    encryptedPassword: Buffer.from(password).toString('base64'),
  }),
  decryptPassword: async (_iv: string, encrypted: string): Promise<string> => {
    if (!encrypted) throw new Error('Encryption key not initialized.');
    return Buffer.from(encrypted, 'base64').toString();
  },
  clearInMemoryKey: async (): Promise<void> => undefined,
}));

// Real Argon2id and XChaCha20-Poly1305.
vi.setConfig({ testTimeout: 60_000 });

const PASSWORD = 'Current-password-1';
const OTHER = 'Earlier-password-2';
const VAULT = 'ADENA_DATA';

let local: Map<string, unknown>;
let salt: Uint8Array;

const storedData = (): Record<string, string> => JSON.parse(local.get(VAULT) as string).data;
const storedBook = (): string => storedData().ADDRESS_BOOK;

const seal = async (value: string, password = PASSWORD, sealSalt = salt): Promise<string> =>
  JSON.stringify(await encryptXChacha20(value, password, sealSalt));

const create = (): {
  walletRepository: WalletRepository;
  repository: WalletAddressRepository;
  service: WalletAddressBookService;
} => {
  const walletRepository = new WalletRepository(
    new StorageManager(new ChromeLocalStorage()),
    new StorageManager(new ChromeSessionStorage()),
  );
  const repository = new WalletAddressRepository(new StorageManager(new ChromeLocalStorage()));
  return { walletRepository, repository, service: new WalletAddressBookService(walletRepository, repository) };
};

/** Stores the raw ADDRESS_BOOK value, as another version or a broken write would have left it. */
const storeBook = async (value: string): Promise<void> => {
  await new StorageManager(new ChromeLocalStorage()).set('ADDRESS_BOOK', value);
};

const ITEM = { id: 'a', name: 'alice', address: 'g1alice', createdAt: '1' };

const UNREADABLE: [string, () => Promise<string>, 'key' | 'format'][] = [
  ['sealed under another password', (): Promise<string> => seal(JSON.stringify([ITEM]), OTHER), 'key'],
  ['sealed under another salt', async (): Promise<string> => seal(JSON.stringify([ITEM]), PASSWORD, await generateKdfSalt()), 'key'],
  ['not JSON', async (): Promise<string> => '{"ciphertext":', 'format'],
  ['JSON that is not sealed data', async (): Promise<string> => JSON.stringify([ITEM]), 'format'],
  ['sealed text that is not JSON', (): Promise<string> => seal('not json'), 'format'],
  ['a sealed value that is not a list', (): Promise<string> => seal(JSON.stringify({ items: [ITEM] })), 'format'],
  ['a list with an empty entry', (): Promise<string> => seal(JSON.stringify([ITEM, null])), 'format'],
  ['a list with an entry without an address', (): Promise<string> => seal(JSON.stringify([{ ...ITEM, address: undefined }])), 'format'],
  ['a list with a name that is not text', (): Promise<string> => seal(JSON.stringify([{ ...ITEM, name: 1 }])), 'format'],
];

beforeEach(async () => {
  ({ local } = installFakeChrome());
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  const { walletRepository } = create();
  salt = await generateKdfSalt();
  await walletRepository.updateKdfSalt(salt);
  await walletRepository.updateWalletPassword(PASSWORD);
});

afterEach(() => {
  vi.restoreAllMocks();
  removeFakeChrome();
});

describe('WalletAddressRepository', () => {
  it('reads nothing stored as an empty book', async () => {
    const { repository } = create();
    expect(await repository.getAddressBook(PASSWORD, salt)).toEqual([]);
    expect(await repository.getAddressBookForChange(PASSWORD, salt)).toEqual({ items: [], setAside: null });
  });

  it('reads the book it stored', async () => {
    const { repository } = create();
    await repository.updateAddressBook([ITEM], PASSWORD, salt);
    expect(await repository.getAddressBook(PASSWORD, salt)).toEqual([ITEM]);
  });

  it.each(UNREADABLE)('tells a stored book %s from an empty one', async (_, value, reason) => {
    const { repository } = create();
    await storeBook(await value());
    const read = repository.getAddressBook(PASSWORD, salt);
    await expect(read).rejects.toBeInstanceOf(AddressBookUnreadableError);
    await expect(read).rejects.toMatchObject({ reason });
  });

  it('hands a book under another key to a change, to be kept aside', async () => {
    const { repository } = create();
    const stored = await seal(JSON.stringify([ITEM]), OTHER);
    await storeBook(stored);
    expect(await repository.getAddressBookForChange(PASSWORD, salt)).toEqual({ items: [], setAside: stored });
  });

  it('keeps each set-aside book once, and removes them with the book', async () => {
    const { repository } = create();
    await repository.updateAddressBook([], PASSWORD, salt, 'first');
    await repository.updateAddressBook([], PASSWORD, salt, 'second');
    await repository.updateAddressBook([], PASSWORD, salt, 'first');
    expect(await repository.getUnreadableAddressBooks()).toEqual(['first', 'second']);

    await repository.deleteAddress();
    expect(storedData().ADDRESS_BOOK).toBe('');
    expect(storedData().UNREADABLE_ADDRESS_BOOKS).toBe('');
    expect(await repository.getUnreadableAddressBooks()).toEqual([]);
  });
});

describe('WalletAddressBookService', () => {
  it('adds to an empty book', async () => {
    const { service } = create();
    await service.addAddressBookItem({ name: 'bob', address: 'g1bob' });
    expect((await service.getAddressBook()).map(item => item.name)).toEqual(['bob']);
  });

  it('keeps a book under another key aside, byte for byte, and starts a new one', async () => {
    const { service, repository } = create();
    const stored = await seal(JSON.stringify([ITEM]), OTHER);
    await storeBook(stored);

    await expect(service.getAddressBook()).rejects.toMatchObject({ reason: 'key' });
    await service.addAddressBookItem({ name: 'bob', address: 'g1bob' });

    expect((await service.getAddressBook()).map(item => item.name)).toEqual(['bob']);
    expect(await repository.getUnreadableAddressBooks()).toEqual([stored]);
    // The earlier password still opens what was kept.
    const [kept] = await repository.getUnreadableAddressBooks();
    expect(JSON.parse(await decryptXChacha20(JSON.parse(kept), OTHER, salt))).toEqual([ITEM]);
  });

  it.each(UNREADABLE)('neither edits nor removes in a book %s, and leaves it as stored', async (_, value) => {
    const { service } = create();
    const stored = await value();
    await storeBook(stored);

    await expect(service.updateAddressBookItemById({ id: 'a', name: 'carol', address: 'g1carol' }))
      .rejects.toBeInstanceOf(AddressBookUnreadableError);
    await expect(service.removeAddressBookItemByAccountId('', 'a'))
      .rejects.toBeInstanceOf(AddressBookUnreadableError);
    expect(storedBook()).toBe(stored);
    expect(storedData().UNREADABLE_ADDRESS_BOOKS).toBeUndefined();
  });

  it.each(UNREADABLE.filter(([, , reason]) => reason === 'format'))(
    'does not add to a book %s, and leaves it as stored',
    async (_, value) => {
      const { service } = create();
      const stored = await value();
      await storeBook(stored);

      await expect(service.addAddressBookItem({ name: 'bob', address: 'g1bob' }))
        .rejects.toMatchObject({ reason: 'format' });
      expect(storedBook()).toBe(stored);
      expect(storedData().UNREADABLE_ADDRESS_BOOKS).toBeUndefined();
    },
  );

  it('reports a locked wallet as locked, not as a broken book, and writes nothing', async () => {
    const { service, walletRepository, repository } = create();
    await repository.updateAddressBook([ITEM], PASSWORD, salt);
    const stored = storedBook();
    await walletRepository.deleteWalletPassword();

    for (const attempt of [
      service.getAddressBook(),
      service.addAddressBookItem({ name: 'bob', address: 'g1bob' }),
      service.updateAddressBookItemById({ ...ITEM, name: 'carol' }),
      service.removeAddressBookItemByAccountId('', 'a'),
    ]) {
      const error = await attempt.then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(AddressBookUnreadableError);
    }
    expect(storedBook()).toBe(stored);

    await walletRepository.updateWalletPassword(PASSWORD);
    expect(await service.getAddressBook()).toEqual([ITEM]);
  });
});
