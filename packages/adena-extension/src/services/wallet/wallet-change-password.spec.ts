// @vitest-environment node
import { openSecret, sealSecret, updateSchedules } from '@common/ai/ai-schedule-store';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { MemoryProvider } from '@common/provider/memory/memory-provider';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { ChromeSessionStorage } from '@common/storage/chrome-session-storage';
import { StorageManager } from '@common/storage/storage-manager';
import {
  addConnectionToken,
  hasConnectionToken,
  readAgentPolicy,
  writeAgentPolicy,
} from '@inject/agent-host/agent-host-settings';
import { lockOnIdle } from '@inject/message/auto-lock';
import { WalletAddressRepository, WalletRepository } from '@repositories/wallet';
import { AdenaWallet } from 'adena-module';

import { WalletService } from './wallet';
import { WalletAddressBookService } from './wallet-address-book';

// The background encrypts the session password; a reversible stand-in is enough here.
vi.mock('@common/utils/crypto-utils', () => ({
  encryptPassword: async (password: string): Promise<object> => ({
    encryptedKey: 'iv',
    encryptedPassword: Buffer.from(password).toString('base64'),
  }),
  decryptPassword: async (_iv: string, encrypted: string): Promise<string> => Buffer.from(encrypted, 'base64').toString(),
  clearInMemoryKey: async (): Promise<void> => undefined,
}));

// The wallet seals itself inside adena-module and keeps Argon2id; the extension's own
// sealing is swapped for the fast one, which also lets a test make it fail.
const sealing = vi.hoisted(() => ({ fail: false }));
vi.mock('adena-module', async (importOriginal) => {
  const { withFastAead } = await import('@inject/agent-host/agent-host-test-aead');
  const fast = await withFastAead(await importOriginal<typeof import('adena-module')>());
  return {
    ...fast,
    encryptXChacha20: async (value: string, password: string, sealSalt: Uint8Array) => {
      if (sealing.fail) throw new Error('cannot seal');
      return fast.encryptXChacha20(value, password, sealSalt);
    },
  };
});

// Each unlock check derives the vault key for real, which is slow on a busy machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const OLD = 'Old-password-1';
const NEW = 'New-password-2';
const MNEMONIC
  = 'source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast';
const AGENT = { pid: 1, start: 'now' };

const VAULT = 'ADENA_DATA';
const SESSION_KEY = 'ENCRYPTED_KEY';
const SESSION_PASSWORD = 'ENCRYPTED_PASSWORD';
const POLICY = 'AGENT_HOST_POLICY';
const GRANTS = 'AGENT_HOST_CONNECTION_GRANTS';
const SECRETS = 'ADENA_AI_SCHEDULE_SECRETS';

type Which = 'old' | 'new' | 'none';

/**
 * Web Locks shared by every service of a test: one holder per name, in request order.
 * Not every Node has them, and without them the services do not wait for each other.
 */
const installLocks = (): { waiting: (name: string) => number } => {
  const tails = new Map<string, Promise<unknown>>();
  const pending = new Map<string, number>();
  const count = (name: string, by: number): void => {
    pending.set(name, (pending.get(name) ?? 0) + by);
  };
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, task: () => Promise<unknown>) => {
        count(name, 1);
        const run = (tails.get(name) ?? Promise.resolve()).then(() => {
          count(name, -1);
          return task();
        });
        tails.set(name, run.catch(() => undefined));
        return run;
      },
    },
  });
  return { waiting: name => pending.get(name) ?? 0 };
};

let locks: ReturnType<typeof installLocks>;
let local: Map<string, unknown>;
let session: Map<string, unknown>;
let salt: Uint8Array;

const createService = (): { service: WalletService; repository: WalletRepository } => {
  const repository = new WalletRepository(
    new StorageManager(new ChromeLocalStorage()),
    new StorageManager(new ChromeSessionStorage()),
  );
  return { service: new WalletService(repository), repository };
};

const storedData = (): Record<string, string> => JSON.parse(local.get(VAULT) as string).data;

const addressBookNames = async (password: string): Promise<string[]> => {
  const book = new WalletAddressRepository(new StorageManager(new ChromeLocalStorage()));
  // A book that does not open with this password has no names for it.
  return book.getAddressBook(password, salt).then(items => items.map(item => item.name), () => []);
};

const whichOf = async (opens: (password: string) => Promise<boolean>): Promise<Which> => {
  if (await opens(NEW)) return 'new';
  if (await opens(OLD)) return 'old';
  return 'none';
};

/** What each piece of stored data opens with, read from storage and not from any cache. */
const state = async (): Promise<Record<'vault' | 'book' | 'session' | 'policy' | 'grants' | 'schedule', Which>> => {
  const stored = session.get(SESSION_PASSWORD) as string | undefined;
  const sessionPassword = stored ? Buffer.from(stored, 'base64').toString() : '';
  return {
    vault: await whichOf(password => AdenaWallet.deserialize(storedData().SERIALIZED, password, salt)
      .then(() => true, () => false)),
    book: await whichOf(async password => (await addressBookNames(password)).includes('friend')),
    session: sessionPassword === NEW ? 'new' : sessionPassword === OLD ? 'old' : 'none',
    policy: await whichOf(async password => (await readAgentPolicy({ password, salt })).maxSpendLimitUgnot === '123'),
    grants: await whichOf(password => hasConnectionToken('account', 'agent', 'token', AGENT, { password, salt })),
    schedule: await whichOf(async password => (await openSecret('s1', { password, salt })) !== null),
  };
};

const UNCHANGED = { vault: 'old', book: 'old', session: 'old', policy: 'old', grants: 'old', schedule: 'old' };
const CHANGED = { vault: 'new', book: 'new', session: 'new', policy: 'new', grants: 'new', schedule: 'new' };

/** Rejects the writes of the storage keys; `times` limits how many. */
const failSet = (area: 'local' | 'session', keys: string | string[], times = Infinity): void => {
  const storage = chrome.storage[area] as unknown as { set: (values: object) => Promise<void> };
  const set = storage.set.bind(storage);
  let left = times;
  vi.spyOn(storage, 'set').mockImplementation(async (values) => {
    if ([keys].flat().some(key => key in values) && left > 0) {
      left -= 1;
      throw new Error(`cannot write ${Object.keys(values)}`);
    }
    await set(values);
  });
};

/** The storage as it was right before the first write of a key: what a closed browser leaves. */
const snapshotBefore = (area: 'local' | 'session', key: string): (() => void) => {
  const storage = chrome.storage[area] as unknown as { set: (values: object) => Promise<void> };
  const set = storage.set.bind(storage);
  let saved: [Map<string, unknown>, Map<string, unknown>] | null = null;
  vi.spyOn(storage, 'set').mockImplementation(async (values) => {
    if (key in values && !saved) saved = [new Map(local), new Map(session)];
    await set(values);
  });
  return () => {
    if (!saved) throw new Error(`${key} was never written`);
    const [savedLocal, savedSession] = saved;
    local.clear();
    savedLocal.forEach((value, name) => local.set(name, value));
    session.clear();
    savedSession.forEach((value, name) => session.set(name, value));
  };
};

beforeEach(async () => {
  ({ local, session } = installFakeChrome());
  locks = installLocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);

  const { service, repository } = createService();
  await service.saveNewWallet(await AdenaWallet.createByMnemonic(MNEMONIC), OLD);
  salt = (await repository.getKdfSalt()) as Uint8Array;

  const addressBook = new WalletAddressBookService(
    repository,
    new WalletAddressRepository(new StorageManager(new ChromeLocalStorage())),
  );
  await repository.updateWalletPassword(OLD);
  await addressBook.addAddressBookItem({ name: 'friend', address: 'g1friend' });

  const key = { password: OLD, salt };
  await writeAgentPolicy(key, { maxSpendLimitUgnot: '123' });
  await addConnectionToken('account', 'agent', 'token', AGENT, true, key);
  const sealed = await sealSecret({ id: 's1', privateKey: 'aa', terms: {} as never }, key);
  await updateSchedules(() => ({ schedules: [{ id: 's1' } as never], secrets: { s1: sealed } }));
});

afterEach(() => {
  sealing.fail = false;
  vi.restoreAllMocks();
  delete (globalThis.navigator as unknown as { locks?: unknown }).locks;
  removeFakeChrome();
});

describe('WalletService.changePassword', () => {
  it('moves everything to the new password', async () => {
    const { service } = createService();

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(await state()).toEqual(CHANGED);
  });

  it.each([
    ['sealing the wallet', (): void => {
      vi.spyOn(AdenaWallet.prototype, 'serialize').mockRejectedValue(new Error('cannot seal'));
    }],
    ['writing the session key', (): void => failSet('session', SESSION_KEY, 1)],
    ['writing the session password', (): void => failSet('session', SESSION_PASSWORD, 1)],
    ['writing the wallet', (): void => failSet('local', VAULT)],
  ])('changes nothing when %s fails, and works on another try', async (_, fail) => {
    const { service } = createService();
    fail();

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(false);
    expect(await state()).toEqual(UNCHANGED);
    // The same document must not go on with a wallet it could not store.
    await expect(service.deserializeWallet(OLD)).resolves.toBeDefined();
    await expect(service.loadWallet()).resolves.toBeDefined();

    vi.restoreAllMocks();
    await expect(service.changePassword(OLD, NEW)).resolves.toBe(true);
    expect(await state()).toEqual(CHANGED);
  });

  it('locks when the previous session password cannot be put back', async () => {
    const { service } = createService();
    failSet('local', VAULT);
    const set = chrome.storage.session.set.bind(chrome.storage.session);
    let sessionWrites = 0;
    vi.spyOn(chrome.storage.session, 'set').mockImplementation(async (values: object) => {
      if (SESSION_PASSWORD in values && ++sessionWrites === 2) throw new Error('cannot restore');
      await set(values as Record<string, unknown>);
    });

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(false);

    expect(await state()).toMatchObject({ vault: 'old', session: 'none' });
    await expect(service.isLocked()).resolves.toBe(true);
    // Unlocking writes the wallet storage back, so it needs working storage again.
    vi.restoreAllMocks();
    await expect(service.equalsPassword(OLD)).resolves.toBe(true);
  });

  it('does not unlock again when the wallet is locked while the change is prepared', async () => {
    const { service } = createService();
    const { serialize } = AdenaWallet.prototype;
    vi.spyOn(AdenaWallet.prototype, 'serialize').mockImplementationOnce(async function (
      this: AdenaWallet,
      ...args: Parameters<typeof serialize>
    ) {
      session.clear();
      return serialize.apply(this, args);
    });

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(false);

    expect(await state()).toEqual({ ...UNCHANGED, session: 'none' });
  });

  it('reports success and drops the agent data that could not be sealed again', async () => {
    const { service } = createService();
    failSet('local', POLICY);

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(await state()).toEqual({ ...CHANGED, policy: 'none', grants: 'none' });
    expect(local.has(POLICY)).toBe(false);
    expect(local.has(GRANTS)).toBe(false);
  });

  it('drops the grants that could not be sealed again', async () => {
    const { service } = createService();
    failSet('local', GRANTS);

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(await state()).toEqual({ ...CHANGED, policy: 'none', grants: 'none' });
    expect(local.has(GRANTS)).toBe(false);
  });

  it('reports success and drops the schedule keys that could not be sealed again', async () => {
    const { service } = createService();
    failSet('local', SECRETS);

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(await state()).toEqual({ ...CHANGED, schedule: 'none' });
    expect(local.has(SECRETS)).toBe(false);
  });

  it('reports success even when the leftovers cannot be removed', async () => {
    const { service } = createService();
    failSet('local', [POLICY, SECRETS]);
    vi.spyOn(chrome.storage.local, 'remove').mockRejectedValue(new Error('cannot remove'));

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(await state()).toMatchObject({ vault: 'new', session: 'new' });
  });

  it('changes nothing when the address book cannot be sealed again', async () => {
    const { service } = createService();
    sealing.fail = true;

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(false);

    expect(await state()).toEqual(UNCHANGED);
  });

  it('leaves an address book that the previous password does not open as it is', async () => {
    const data = JSON.parse(local.get(VAULT) as string);
    data.data.ADDRESS_BOOK = JSON.stringify({ ciphertext: 'AAAA', nonce: 'AAAA' });
    local.set(VAULT, JSON.stringify(data));

    await expect(createService().service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(storedData().ADDRESS_BOOK).toBe(data.data.ADDRESS_BOOK);
    expect((await state()).vault).toBe('new');
  });

  it('keeps writes made from another window during the change under the new password', async () => {
    const changing = createService().service;
    const other = createService();
    const otherBook = new WalletAddressBookService(
      other.repository,
      new WalletAddressRepository(new StorageManager(new ChromeLocalStorage())),
    );
    const set = chrome.storage.session.set.bind(chrome.storage.session);
    let writes: Promise<unknown> | null = null;
    let waiting = 0;
    vi.spyOn(chrome.storage.session, 'set').mockImplementation(async (values: object) => {
      if (SESSION_KEY in values && !writes) {
        // Started while the previous password is still the session one.
        writes = Promise.all([
          other.service.mutateWallet(() => ({})),
          otherBook.addAddressBookItem({ name: 'later', address: 'g1later' }),
        ]);
        await new Promise(resolve => setTimeout(resolve, 50));
        waiting = locks.waiting('adena-password-change');
      }
      await set(values as Record<string, unknown>);
    });

    await expect(changing.changePassword(OLD, NEW)).resolves.toBe(true);
    await writes;

    // Both writes stood behind the change that was still running.
    expect(waiting).toBe(2);
    expect(await state()).toEqual(CHANGED);
    expect(await addressBookNames(NEW)).toEqual(['friend', 'later']);
  });

  it('keeps both changes working when two run at once', async () => {
    const first = createService().service;
    const second = createService().service;

    await expect(Promise.all([first.changePassword(OLD, NEW), second.changePassword(OLD, NEW)])).resolves.toEqual([true, true]);

    expect(await state()).toEqual(CHANGED);
  });

  it('reports success to only one of two windows that change to different passwords', async () => {
    const first = createService().service;
    const second = createService().service;
    // Both windows check the password that was entered before either one changes it.
    await expect(Promise.all([first.equalsPassword(OLD), second.equalsPassword(OLD)])).resolves.toEqual([true, true]);

    await expect(Promise.all([first.changePassword(OLD, NEW), second.changePassword(OLD, 'Third-password-3')]))
      .resolves.toEqual([true, false]);

    expect(await state()).toEqual(CHANGED);
  });

  it('does not report success for a session password that does not open the wallet', async () => {
    const { service, repository } = createService();
    // What a change cut short by a closed popup leaves.
    await repository.updateWalletPassword(NEW);

    await expect(service.changePassword(OLD, NEW)).resolves.toBe(false);
  });
});

describe('a browser closed during a password change', () => {
  it.each([
    ['the session password', 'session', SESSION_KEY, 'old', OLD],
    ['the wallet', 'local', VAULT, 'old', OLD],
    ['the agent policy', 'local', POLICY, 'new', NEW],
    ['the grants', 'local', GRANTS, 'new', NEW],
    ['the schedule keys', 'local', SECRETS, 'new', NEW],
  ] as const)('before writing %s leaves nothing stuck after a restart', async (_, area, key, vault, valid) => {
    const restore = snapshotBefore(area, key);
    await createService().service.changePassword(OLD, NEW);
    restore();
    session.clear();

    const { service } = createService();
    await expect(service.equalsPassword(valid)).resolves.toBe(true);
    await service.updatePassword(valid);
    await expect(service.loadWallet()).resolves.toBeDefined();
    // The address book is written together with the wallet.
    expect(await state()).toMatchObject({ vault, book: vault });

    // Unreadable agent data reads as the default and takes new values.
    const vaultKey = { password: valid, salt };
    await writeAgentPolicy(vaultKey, { maxSpendLimitUgnot: '123' });
    await addConnectionToken('account', 'agent', 'token', AGENT, false, vaultKey);
    expect(await state()).toMatchObject({ policy: vault, grants: vault });
  });

  it('keeps the popup from sticking when only the popup closed before the wallet was written', async () => {
    const restore = snapshotBefore('local', VAULT);
    await createService().service.changePassword(OLD, NEW);
    restore();

    const { service } = createService();
    await expect(service.loadWallet()).rejects.toThrow();
    await expect(service.loadWalletOrLock()).resolves.toBeNull();

    await expect(service.isLocked()).resolves.toBe(true);
    await expect(service.equalsPassword(OLD)).resolves.toBe(true);
  });

  it('does not lock a wallet that opens', async () => {
    const { service } = createService();

    await expect(service.loadWalletOrLock()).resolves.not.toBeNull();

    await expect(service.isLocked()).resolves.toBe(false);
  });

  it('waits for a running change before it decides to lock', async () => {
    const changing = createService().service;
    const loading = createService().service;
    const set = chrome.storage.local.set.bind(chrome.storage.local);
    let recovered: Promise<unknown> | null = null;
    vi.spyOn(chrome.storage.local, 'set').mockImplementation(async (values: object) => {
      // The session already has the new password, the wallet not yet.
      if (VAULT in values && !recovered) recovered = loading.loadWalletOrLock();
      await set(values as Record<string, unknown>);
    });

    await expect(changing.changePassword(OLD, NEW)).resolves.toBe(true);

    await expect(recovered).resolves.not.toBeNull();
    expect(await state()).toEqual(CHANGED);
  });
});

describe('a window whose copy of the storage is behind', () => {
  const addressBookOf = (repository: WalletRepository): WalletAddressBookService =>
    new WalletAddressBookService(
      repository,
      new WalletAddressRepository(new StorageManager(new ChromeLocalStorage())),
    );

  /** A window that has read the storage and does not yet hear of later writes. */
  const createStaleWindow = async (): Promise<{ service: WalletService; book: WalletAddressBookService }> => {
    vi.spyOn(chrome.storage.onChanged, 'addListener').mockImplementation(() => undefined);
    const repository = new WalletRepository(
      new StorageManager(new ChromeLocalStorage()),
      new StorageManager(new ChromeSessionStorage()),
    );
    const bookStorage = new StorageManager(new ChromeLocalStorage());
    const service = new WalletService(repository);
    const book = new WalletAddressBookService(repository, new WalletAddressRepository(bookStorage));
    // Reading through an unlock leaves a copy in both.
    await service.equalsPassword(OLD);
    await bookStorage.updatePassword(OLD);
    vi.mocked(chrome.storage.onChanged.addListener).mockRestore();
    return { service, book };
  };

  it('keeps a contact and a wallet change saved by another window', async () => {
    const stale = await createStaleWindow();
    const other = createService();
    await addressBookOf(other.repository).addAddressBookItem({ name: 'later', address: 'g1later' });
    await other.service.mutateWallet((wallet) => {
      wallet.accounts[0].name = 'renamed';
      return {};
    });

    await expect(stale.service.changePassword(OLD, NEW)).resolves.toBe(true);

    expect(await addressBookNames(NEW)).toEqual(['friend', 'later']);
    const stored = await AdenaWallet.deserialize(storedData().SERIALIZED, NEW, salt);
    expect(stored.accounts[0].name).toBe('renamed');
  });

  it('adds a contact to the address book another window sealed again', async () => {
    const stale = await createStaleWindow();
    await expect(createService().service.changePassword(OLD, NEW)).resolves.toBe(true);

    await stale.book.addAddressBookItem({ name: 'later', address: 'g1later' });

    expect(await addressBookNames(NEW)).toEqual(['friend', 'later']);
  });

  it('does not lock over a password changed by another window', async () => {
    const stale = await createStaleWindow();
    await expect(createService().service.changePassword(OLD, NEW)).resolves.toBe(true);

    await expect(stale.service.loadWalletOrLock()).resolves.not.toBeNull();

    await expect(stale.service.isLocked()).resolves.toBe(false);
  });
});

/** Asks for a lock at the nth write of the session key, and gives it time to finish first. */
const lockAtSessionWrite = (nth: number, lock: () => Promise<void>): (() => Promise<void>) => {
  const set = chrome.storage.session.set.bind(chrome.storage.session);
  let writes = 0;
  let locking: Promise<void> | null = null;
  vi.spyOn(chrome.storage.session, 'set').mockImplementation(async (values: Record<string, unknown>) => {
    // Removing a session value writes an empty one first, which is not a password write.
    if (values[SESSION_KEY] && ++writes === nth) {
      locking = lock();
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    await set(values);
  });
  return async (): Promise<void> => {
    if (!locking) throw new Error('no lock was asked for');
    await locking;
  };
};

describe.each([
  ['the lock button', (): Promise<void> => createService().service.lockWallet()],
  ['the auto-lock', (): Promise<void> => lockOnIdle(new MemoryProvider())],
])('a lock by %s during a password change', (_, lock) => {
  beforeEach(() => {
    Object.assign(chrome.storage.session, { clear: async () => session.clear() });
  });

  it('holds when it comes while the new password is being written', async () => {
    const locked = lockAtSessionWrite(1, lock);

    await expect(createService().service.changePassword(OLD, NEW)).resolves.toBe(true);
    await locked();

    expect(await state()).toEqual({ ...CHANGED, session: 'none' });
  });

  it('holds when it comes while the previous password is being restored', async () => {
    failSet('local', VAULT);
    const locked = lockAtSessionWrite(2, lock);

    await expect(createService().service.changePassword(OLD, NEW)).resolves.toBe(false);
    await locked();

    expect(await state()).toEqual({ ...UNCHANGED, session: 'none' });
  });
});
