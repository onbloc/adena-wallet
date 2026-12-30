import { openAiTab } from '@common/ai/ai-tab';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { WALLET_RESET_LOCK } from '@common/constants/storage.constant';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { ChromeSessionStorage } from '@common/storage/chrome-session-storage';
import { StorageManager } from '@common/storage/storage-manager';
import { withPasswordLock } from '@common/utils/password-lock';
import { ChainRepository } from '@repositories/common/chain';
import { TokenRepository } from '@repositories/common/token';
import { SessionRepository } from '@repositories/session';
import {
  WalletAccountRepository,
  WalletAddressRepository,
  WalletEstablishAtomOneRepository,
  WalletEstablishRepository,
  WalletRepository,
} from '@repositories/wallet';
import { ChainService } from '@services/resource/chain';
import { TokenService } from '@services/resource/token';
import { WalletService } from '@services/wallet/wallet';
import { WalletAccountService } from '@services/wallet/wallet-account';
import { WalletAddressBookService } from '@services/wallet/wallet-address-book';
import { WalletEstablishService } from '@services/wallet/wallet-establish';
import { WalletEstablishAtomOneService } from '@services/wallet/wallet-establish-atomone';
import { WalletState } from '@states';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import React from 'react';

import { useClear } from './use-clear';

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  initWallet: vi.fn(async () => true),
  initNetworkMetainfos: vi.fn(async () => true),
}));

vi.mock('./use-context', () => ({
  useAdenaContext: (): unknown => mocks.context,
  useWalletContext: (): unknown => ({
    initWallet: mocks.initWallet,
    initNetworkMetainfos: mocks.initNetworkMetainfos,
  }),
}));
// The password is encrypted by the background worker, which is not here.
vi.mock('@common/utils/crypto-utils', () => ({
  clearInMemoryKey: async (): Promise<void> => undefined,
  encryptPassword: async (password: string): Promise<object> => ({ encryptedKey: 'key', encryptedPassword: password }),
  decryptPassword: async (_iv: string, password: string): Promise<string> => password,
}));

const PASSWORD = 'Test-password-1!';
const BACKUPS = ['ADENA_DATA_1700000000000', 'ADENA_DATA_1750000000000'];
const SIMILAR = ['ADENA_DATA_BACKUP', 'ADENA_DATA_1700000000000_x', 'X_ADENA_DATA_1700000000000', 'ADENA_DATA_', 'ADENA_DATA_2'];
const DRAFT = 'ADENA_AI_TAB_HANDOFF:draft';

const profile = {
  NETWORKS: [{ id: 'custom' }],
  ATOMONE_NETWORKS: [{ id: 'atomone' }],
  SERIALIZED: 'vault',
  ENCRYPTED_STORED_PASSWORD: 'old-password',
  KDF_SALT: 'c2FsdHNhbHRzYWx0c2FsdA==',
  WALLET_ID: 'wallet-id',
  CURRENT_ACCOUNT_ID: 'account',
  ACCOUNT_NAMES: { account: 'Savings' },
  ESTABLISH_SITES: { account: [{ hostname: 'a.example' }] },
  ESTABLISH_ATOMONE_SITES: { account: [{ hostname: 'b.example' }] },
  ADDRESS_BOOK: 'contacts',
  UNREADABLE_ADDRESS_BOOKS: '["old contacts"]',
  ACCOUNT_TOKEN_METAINFOS: { account: [{ tokenId: 'token' }] },
  ACCOUNT_GRC721_COLLECTIONS: { account: { chain: [{ packagePath: 'nft' }] } },
  ACCOUNT_GRC721_PINNED_PACKAGES: { account: { chain: ['nft'] } },
  SESSIONS: { address: { name: 'session' } },
};

describe('wallet reset', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let windows: { id: number; type: string }[];
  const removeWindow = vi.fn(async (_id: number) => undefined);
  let jotai = createStore();
  let repository: WalletRepository;

  const blob = (): Record<string, unknown> => JSON.parse(areas.local.get('ADENA_DATA') as string).data;

  const renderClear = (): (() => Promise<boolean>) => {
    const wrapper = ({ children }: { children: React.ReactNode }): React.ReactElement => (
      <Provider store={jotai}>
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      </Provider>
    );
    return renderHook(() => useClear(), { wrapper }).result.current.clear;
  };

  const seed = (version = 30): void => {
    areas.local.set('ADENA_DATA', JSON.stringify({ version, data: profile }));
    [...BACKUPS, ...SIMILAR].forEach(key => areas.local.set(key, 'copy'));
    areas.local.set('ADENA_SIDE_PANEL_MODE', true);
    areas.local.set('ACCOUNT_NAMES', '{"account":"Savings"}');
    areas.local.set('ACCOUNT_TOKEN_METAINFOS', '{"account":[]}');
    areas.local.set('ADENA_AI_ACTIVITY', [{ id: 'activity' }]);
    areas.local.set('TOKEN_ORDER:account:chain:none', { order: [] });
    areas.local.set('GRC721_SYNC', {});
    areas.local.set('AGENT_HOST_CONNECTION_TOKENS', {});
    areas.session.set('ENCRYPTED_KEY', 'key');
    areas.session.set('ENCRYPTED_PASSWORD', PASSWORD);
    areas.session.set('ADENA_AI_TOKEN:account', { accessToken: 'token', expiresAt: 1 });
    areas.session.set(DRAFT, { text: 'a draft', at: Date.now() });
    areas.session.set('OTHER', 'kept');
  };

  // One for the file: the token order cache keeps the storage it saw first.
  beforeAll(() => {
    areas = installFakeChrome();
  });

  afterAll(removeFakeChrome);

  beforeEach(() => {
    jotai = createStore();
    areas.local.clear();
    areas.session.clear();
    windows = [{ id: 1, type: 'normal' }, { id: 2, type: 'popup' }, { id: 3, type: 'popup' }];
    removeWindow.mockClear();
    Object.assign(chrome, {
      windows: {
        getAll: async () => windows,
        getCurrent: async () => windows[0],
        remove: removeWindow,
      },
      tabs: { create: vi.fn(async () => ({})) },
    });
    vi.spyOn(window, 'close').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const local = new StorageManager(new ChromeLocalStorage());
    const session = new StorageManager(new ChromeSessionStorage());
    const chainRegistry = {} as never;
    const walletRepository = new WalletRepository(local, session);
    repository = walletRepository;
    mocks.initWallet.mockClear();
    mocks.initNetworkMetainfos.mockClear();
    mocks.context = {
      walletService: new WalletService(walletRepository),
      accountService: new WalletAccountService(new WalletAccountRepository(local), null),
      addressBookService: new WalletAddressBookService(walletRepository, new WalletAddressRepository(local)),
      chainService: new ChainService(new ChainRepository(local, {} as never)),
      establishService: new WalletEstablishService(new WalletEstablishRepository(local), chainRegistry),
      establishAtomOneService: new WalletEstablishAtomOneService(new WalletEstablishAtomOneRepository(local), chainRegistry),
      sessionRepository: new SessionRepository(local),
      tokenService: new TokenService(new TokenRepository(local, {} as never, null, null)),
    };
    jotai.set(WalletState.currentAccount, { id: 'account' } as never);
  });

  afterEach(() => {
    delete (navigator as unknown as { locks?: unknown }).locks;
    vi.restoreAllMocks();
  });

  /** Web Locks, shared by every page: one holder of a name at a time. */
  const installFakeLocks = (): void => {
    const queues = new Map<string, Promise<unknown>>();
    const request = (name: string, task: () => Promise<unknown>): Promise<unknown> => {
      const result = (queues.get(name) ?? Promise.resolve()).then(task);
      queues.set(name, result.catch(() => undefined));
      return result;
    };
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
  };

  const newWallet = { serialize: async (): Promise<string> => 'new-vault' } as never;
  const walletService = (): WalletService => mocks.context.walletService as WalletService;

  it('removes what another page was still writing under the password', async () => {
    seed();
    installFakeLocks();
    let finish: () => void = () => undefined;
    const writing = withPasswordLock(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      await new ChromeLocalStorage().set('SERIALIZED', 'late-vault');
    });

    const reset = renderClear()();
    // A reset that does not wait is over by then.
    await Promise.race([reset, new Promise(resolve => setTimeout(resolve, 100))]);
    finish();
    await Promise.all([writing, reset]);

    expectNoWalletData();
  });

  it('keeps a wallet another page sets up while it runs', async () => {
    seed();
    installFakeLocks();
    const { tokenService } = mocks.context as { tokenService: TokenService };
    const clearTokens = tokenService.clear;
    let saved: Promise<void> | undefined;
    // The vault is gone by now, so another page can offer setup.
    tokenService.clear = async (): Promise<boolean> => {
      await clearTokens();
      saved ??= walletService().saveNewWallet(newWallet, 'New-password-1!');
      // Lets a save that does not wait land before the second pass.
      await Promise.race([saved, new Promise(resolve => setTimeout(resolve, 100))]);
      return true;
    };

    await renderClear()();
    await saved;

    expect(blob().SERIALIZED).toBe('new-vault');
    expect(areas.session.get('ENCRYPTED_PASSWORD')).toBe('New-password-1!');
  });

  it('does not reset a wallet set up after a failed reset removed the last one', async () => {
    seed();
    const clear = renderClear();
    const { tokenService } = mocks.context as { tokenService: TokenService };
    const clearTokens = tokenService.clear;
    tokenService.clear = async (): Promise<boolean> => {
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    tokenService.clear = clearTokens;
    await walletService().saveNewWallet(newWallet, 'New-password-1!');

    await expect(clear()).resolves.toBe(true);

    expect(blob().SERIALIZED).toBe('new-vault');
    // The failed reset had cleared this page, which now shows the new wallet.
    expect(mocks.initWallet).toHaveBeenCalled();
    expect(mocks.initNetworkMetainfos).toHaveBeenCalled();
  });

  /** A reset in which the step run after the wallet fails. */
  const failAfterWallet = async (clear: () => Promise<boolean>): Promise<void> => {
    const { tokenService } = mocks.context as { tokenService: TokenService };
    const clearTokens = tokenService.clear;
    tokenService.clear = async (): Promise<boolean> => {
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    tokenService.clear = clearTokens;
  };

  /** A failed reset that removed the wallet, followed by setup on another page. */
  const failThenSetUp = async (clear: () => Promise<boolean>): Promise<void> => {
    await failAfterWallet(clear);
    await walletService().saveNewWallet(newWallet, 'New-password-1!');
  };

  it('lets go of the screen when the page cannot reload the new wallet', async () => {
    seed();
    const clear = renderClear();
    await failThenSetUp(clear);
    mocks.initNetworkMetainfos.mockRejectedValueOnce(new Error('offline'));

    await expect(clear()).resolves.toBe(true);

    expect(jotai.get(WalletState.resetStatus)).toBe('NONE');
    expect(blob().SERIALIZED).toBe('new-vault');
  });

  it('removes nothing while it cannot read what a retry would remove', async () => {
    seed();
    const clear = renderClear();
    await failThenSetUp(clear);
    const { getKdfSalt } = repository;
    repository.getKdfSalt = async (): Promise<Uint8Array | null> => {
      throw new Error('unreadable');
    };

    await expect(clear()).rejects.toThrow('unreadable');

    expect(jotai.get(WalletState.resetStatus)).toBe('FAILED');
    expect(blob().SERIALIZED).toBe('new-vault');

    repository.getKdfSalt = getKdfSalt;
    await clear();
    expect(blob().SERIALIZED).toBe('new-vault');
  });

  it('saves a new wallet with its salt when this page still holds the removed one', async () => {
    seed();
    // A write leaves this page holding the stored data.
    await repository.updatedQuestionnaireExpiredDate(1);
    // Removed by another page, whose change event has not arrived.
    areas.local.set('ADENA_DATA', JSON.stringify({ version: 30, data: {} }));

    await walletService().saveNewWallet(newWallet, 'New-password-1!');

    expect(blob().KDF_SALT).toBeTruthy();
  });

  it('keeps a new wallet when the failed reset could not read what was left', async () => {
    seed();
    const clear = renderClear();
    const { tokenService } = mocks.context as { tokenService: TokenService };
    const clearTokens = tokenService.clear;
    const { getKdfSalt } = repository;
    tokenService.clear = async (): Promise<boolean> => {
      repository.getKdfSalt = async (): Promise<Uint8Array | null> => {
        throw new Error('unreadable');
      };
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    tokenService.clear = clearTokens;
    repository.getKdfSalt = getKdfSalt;
    await walletService().saveNewWallet(newWallet, 'New-password-1!');

    await clear();

    expect(blob().SERIALIZED).toBe('new-vault');
  });

  it('keeps a new wallet when the failed reset could not remove the salt', async () => {
    seed();
    const clear = renderClear();
    const { deleteKdfSalt } = repository;
    repository.deleteKdfSalt = async (): Promise<boolean> => {
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    repository.deleteKdfSalt = deleteKdfSalt;
    await walletService().saveNewWallet(newWallet, 'New-password-1!');

    await clear();

    expect(blob().SERIALIZED).toBe('new-vault');
  });

  it('leaves a wallet it cannot tell from the one being reset until the reset is started over', async () => {
    seed();
    const service = walletService();
    const clearWallet = service.clear;
    const { getKdfSalt } = repository;
    // Storage that cannot be read as the screen opens and the reset starts, nor written while it runs.
    repository.getKdfSalt = async (): Promise<Uint8Array | null> => {
      throw new Error('unreadable');
    };
    const clear = renderClear();
    service.clear = async (): Promise<boolean> => {
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    repository.getKdfSalt = getKdfSalt;
    service.clear = clearWallet;

    // However often it is retried: the screen stays failed and removes nothing.
    await expect(clear()).resolves.toBe(false);
    await expect(clear()).resolves.toBe(false);
    expect(jotai.get(WalletState.resetStatus)).toBe('FAILED');
    expect(blob().SERIALIZED).toBe('vault');

    // The screen was left, and the reset asked for again.
    jotai.set(WalletState.resetStatus, 'NONE');
    await expect(clear()).resolves.toBe(true);
    expectNoWalletData();
  });

  it('changes nothing of a stored wallet when setup cannot read whether there is one', async () => {
    seed();
    repository.getSerializedWallet = async (): Promise<string> => {
      throw new Error('unreadable');
    };
    // A setup that stops before its wallet is stored.
    const aborted = {
      serialize: async (): Promise<string> => {
        throw new Error('aborted');
      },
    } as never;

    await expect(walletService().saveNewWallet(aborted, 'New-password-1!')).rejects.toThrow('unreadable');

    expect([blob().SERIALIZED, blob().KDF_SALT]).toEqual([profile.SERIALIZED, profile.KDF_SALT]);
  });

  it('removes a vault an open page wrote back after a failed reset', async () => {
    seed();
    const clear = renderClear();
    await failAfterWallet(clear);
    // A late account update restores the vault, never the salt setup saves with it.
    await new ChromeLocalStorage().set('SERIALIZED', 'late-vault');

    await clear();

    expectNoWalletData();
  });

  it('resets again when the failed reset could not read what was left', async () => {
    seed();
    const clear = renderClear();
    const service = walletService();
    const clearWallet = service.clear;
    const { getSerializedWallet, getKdfSalt } = repository;
    service.clear = async (): Promise<boolean> => {
      repository.getSerializedWallet = async (): Promise<string> => {
        throw new Error('unreadable');
      };
      repository.getKdfSalt = async (): Promise<Uint8Array | null> => {
        throw new Error('unreadable');
      };
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    service.clear = clearWallet;
    Object.assign(repository, { getSerializedWallet, getKdfSalt });

    await clear();

    expectNoWalletData();
  });

  it('resets again when the failed reset left the wallet', async () => {
    seed();
    const clear = renderClear();
    const service = walletService();
    const clearWallet = service.clear;
    service.clear = async (): Promise<boolean> => {
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    service.clear = clearWallet;

    await clear();

    expectNoWalletData();
  });

  it('resets on a retry when the storage could only be read as the screen opened', async () => {
    seed();
    const clear = renderClear();
    // Lets the read of the opened screen finish.
    await new Promise(resolve => setTimeout(resolve, 0));
    const service = walletService();
    const clearWallet = service.clear;
    const { getKdfSalt } = repository;
    repository.getKdfSalt = async (): Promise<Uint8Array | null> => {
      throw new Error('unreadable');
    };
    service.clear = async (): Promise<boolean> => {
      throw new Error('stuck');
    };
    await expect(clear()).rejects.toThrow('stuck');
    repository.getKdfSalt = getKdfSalt;
    service.clear = clearWallet;

    await expect(clear()).resolves.toBe(true);

    expectNoWalletData();
  });

  describe('with a wallet that another page replaces', () => {
    const fakeWallet = (vault: string): never => ({ serialize: async (): Promise<string> => vault }) as never;
    const otherPage = (): WalletService => new WalletService(new WalletRepository(
      new StorageManager(new ChromeLocalStorage()),
      new StorageManager(new ChromeSessionStorage()),
    ));

    const setUpAgain = async (wallet: never): Promise<void> => {
      await otherPage().clear();
      await otherPage().saveNewWallet(wallet, 'New-password-1!');
    };
    const restore = (wallet: never): Promise<void> =>
      otherPage().saveNewWallet(wallet, 'New-password-1!', { replaceExisting: true });

    /** As the provider does with the wallet on screen. */
    const show = (wallet: never): void => {
      walletService().setCurrentWalletResolver(() => wallet);
    };

    describe.each([
      ['a reset and a new setup', setUpAgain],
      ['a seed phrase restore', restore],
    ])('by %s', (_way, replace) => {
      it.each([
        ['unlocked', true],
        ['locked', false],
      ])('keeps the new wallet in a window that is %s, and resets it when asked again', async (_state, isShown) => {
        const [first, second] = [fakeWallet('first-vault'), fakeWallet('second-vault')];
        await setUpAgain(first);
        if (isShown) {
          show(first);
          mocks.initWallet.mockImplementationOnce(async () => {
            show(second);
            return true;
          });
        }
        const clear = renderClear();
        await new Promise(resolve => setTimeout(resolve, 0));
        await replace(second);

        await expect(clear()).resolves.toBe(true);

        expect(blob().SERIALIZED).toBe('second-vault');
        expect(areas.session.get('ENCRYPTED_PASSWORD')).toBe('New-password-1!');
        // The page takes up the new wallet, without what it held of the old one.
        expect(mocks.initWallet).toHaveBeenCalledTimes(1);
        expect(jotai.get(WalletState.currentAccount)).toBeNull();
        expect(jotai.get(WalletState.resetStatus)).toBe('NONE');

        await expect(clear()).resolves.toBe(true);
        expect(blob().SERIALIZED).toBe('');
      });

      it('keeps the new wallet when this page takes it up while the reset waits', async () => {
        const [first, second] = [fakeWallet('first-vault'), fakeWallet('second-vault')];
        await setUpAgain(first);
        show(first);
        const clear = renderClear();
        let isReplaced = false;
        // The reset gets its lock only once the other page is done with it.
        const request = async (name: string, task: () => Promise<unknown>): Promise<unknown> => {
          if (name === WALLET_RESET_LOCK && !isReplaced) {
            isReplaced = true;
            await replace(second);
            show(second);
          }
          return task();
        };
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });

        await clear();

        expect(isReplaced).toBe(true);
        expect(blob().SERIALIZED).toBe('second-vault');
      });
    });

    it('resets the wallet stored as the screen opens in a window that was locked with another one', async () => {
      const [first, second] = [fakeWallet('first-vault'), fakeWallet('second-vault')];
      await setUpAgain(first);
      show(first);
      await walletService().lockWallet();
      await setUpAgain(second);

      await expect(renderClear()()).resolves.toBe(true);

      expect(blob().SERIALIZED).toBe('');
      expect(mocks.initWallet).not.toHaveBeenCalled();
    });
  });

  const expectNoWalletData = (): void => {
    const data = blob();
    for (const key of Object.keys(profile)) {
      expect([key, ['', undefined, '{}'].includes(data[key] as string) || JSON.stringify(data[key]) === '{}'])
        .toEqual([key, true]);
    }
  };

  it('leaves only what does not belong to the wallet', async () => {
    seed();

    await renderClear()();

    expectNoWalletData();
    expect([...areas.local.keys()].sort()).toEqual(['ADENA_DATA', 'ADENA_SIDE_PANEL_MODE', ...SIMILAR].sort());
    expect([...areas.session.keys()]).toEqual(['OTHER']);
  });

  it('also resets a profile that was never migrated', async () => {
    seed(17);

    await renderClear()();

    expectNoWalletData();
    BACKUPS.forEach(key => expect(areas.local.has(key)).toBe(false));
  });

  it.each(['ADENA_AI_ACTIVITY', BACKUPS[0], 'AGENT_HOST_CONNECTION_TOKENS'])(
    'removes the rest and fails when %s cannot be removed',
    async (stuck) => {
      seed();
      const remove = chrome.storage.local.remove.bind(chrome.storage.local);
      vi.spyOn(chrome.storage.local, 'remove').mockImplementation((async (keys: string | string[]) => {
        if ([keys].flat().includes(stuck)) throw new Error('stuck');
        await remove(keys);
      }) as never);

      await expect(renderClear()()).rejects.toThrow('stuck');

      expectNoWalletData();
      expect(areas.session.has(DRAFT)).toBe(false);
      expect(areas.session.has('ADENA_AI_TOKEN:account')).toBe(false);
      expect(areas.local.has('TOKEN_ORDER:account:chain:none')).toBe(false);
    },
  );

  it('removes what another page wrote while it ran', async () => {
    seed();
    const { tokenService } = mocks.context as { tokenService: TokenService };
    const clearTokens = tokenService.clear;
    let written = false;
    // After every other removal has run once.
    tokenService.clear = async (): Promise<boolean> => {
      await clearTokens();
      if (!written) {
        written = true;
        await chrome.storage.local.set({
          ADENA_DATA: JSON.stringify({ version: 30, data: profile }),
          'TOKEN_ORDER:account:chain:none': { order: [] },
        });
      }
      return true;
    };

    await renderClear()();

    expectNoWalletData();
    expect(areas.local.has('TOKEN_ORDER:account:chain:none')).toBe(false);
  });

  it('goes on when a window cannot be closed, and keeps its own window open', async () => {
    seed();
    windows = [{ id: 2, type: 'popup' }, { id: 3, type: 'popup' }, { id: 4, type: 'popup' }];
    removeWindow.mockRejectedValueOnce(new Error('No window with id: 3'));

    await renderClear()();

    expect(removeWindow.mock.calls).toEqual([[3], [4]]);
    expectNoWalletData();
  });

  // The app reads the account to seed its token list, which would write it back.
  it('drops the current account before anything is removed', async () => {
    seed();
    const { walletService } = mocks.context as { walletService: WalletService };
    const clearWallet = walletService.clear;
    let held: unknown = 'not read';
    walletService.clear = async (): Promise<boolean> => {
      held = jotai.get(WalletState.currentAccount);
      return clearWallet();
    };

    await renderClear()();

    expect(held).toBeNull();
  });

  it('writes no draft once the password is gone', async () => {
    await openAiTab({ accountKey: 'account', path: '/wallet', text: 'late' });

    expect([...areas.session.keys()]).toEqual([]);
  });
});
