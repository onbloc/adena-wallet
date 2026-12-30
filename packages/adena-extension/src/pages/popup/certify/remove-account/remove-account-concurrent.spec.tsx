import {
  createService,
  openWindow,
  setUpWindows,
  storedWallet,
  tearDownWindows,
  TestWindow,
} from '@services/wallet/testing/two-windows';
import { WalletState } from '@states';
import { fireEvent, render, screen } from '@testing-library/react';
import { RoutePath } from '@types';
import { Account, AdenaWallet, PrivateKeyKeyring, SingleAccount, Wallet } from 'adena-module';
import { createStore, Provider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { RemoveAccount } from '.';

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  wallet: null as unknown,
  currentAccount: null as unknown,
  navigate: vi.fn(),
}));

vi.mock('@common/utils/crypto-utils', () => ({
  encryptPassword: async (password: string): Promise<object> => ({
    encryptedKey: 'iv',
    encryptedPassword: Buffer.from(password).toString('base64'),
  }),
  decryptPassword: async (_iv: string, encrypted: string): Promise<string> =>
    Buffer.from(encrypted, 'base64').toString(),
  clearInMemoryKey: async (): Promise<void> => undefined,
}));
vi.mock('@hooks/use-sessions', () => ({ SESSIONS_QUERY_KEY: 'sessions' }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: (): unknown => ({ invalidateQueries: vi.fn(), clear: vi.fn() }),
}));
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => mocks.context,
  useWalletContext: (): unknown => ({
    wallet: mocks.wallet,
    initWallet: async (): Promise<boolean> => true,
    initNetworkMetainfos: async (): Promise<boolean> => true,
  }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({
    currentAccount: mocks.currentAccount,
    showCurrentAccount: (account: unknown): void => {
      mocks.currentAccount = account;
    },
  }),
}));
// Read as having no schedule: the click is not held back for them here.
vi.mock('@hooks/ai/use-leftover-schedules', async importOriginal => ({
  ...(await importOriginal<object>()),
  useLeftoverSchedules: (): unknown[] => [],
}));
vi.mock('@hooks/use-wallet', () => ({ useWallet: (): unknown => ({ existWallet: true }) }));
vi.mock('@hooks/use-extension-window-manager', () => ({
  default: (): unknown => ({ closeAllExtensionWindows: async (): Promise<void> => undefined }),
}));
vi.mock('@hooks/helpers/token-order-cache', () => ({ clearTokenOrderCache: async (): Promise<void> => undefined }));
vi.mock('@hooks/use-app-navigate', () => ({
  default: (): unknown => ({ navigate: mocks.navigate, goBack: vi.fn() }),
}));
vi.mock('@components/atoms', () => ({
  Text: ({ children }: { children: React.ReactNode }): React.ReactNode => <p>{children}</p>,
  ErrorText: ({ text }: { text: string }): React.ReactNode => <p role='alert'>{text}</p>,
}));
vi.mock('@components/molecules', () => ({
  CancelAndConfirmButton: ({ confirmButtonProps }: {
    confirmButtonProps: { onClick: () => void };
  }): React.ReactNode => <button onClick={confirmButtonProps.onClick}>Remove</button>,
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const LIST_CHANGED = 'The account list has changed. Please try again.';

let local: Map<string, unknown>;
let jotai: ReturnType<typeof createStore>;

const storedData = (): Record<string, unknown> =>
  JSON.parse((local.get('ADENA_DATA') as string | undefined) ?? '{"data":{}}').data;
const isStored = (): boolean => !!storedData().SERIALIZED;
const storedIds = async (): Promise<string[]> => (await storedWallet()).accounts.map(({ id }) => id);

const addKey = async (wallet: AdenaWallet, keyByte: string): Promise<Account> => {
  const keyring = await PrivateKeyKeyring.fromPrivateKeyStr(keyByte.repeat(32));
  const account = await SingleAccount.createBy(keyring, wallet.nextAccountName);
  wallet.addKeyring(keyring);
  wallet.addAccount(account);
  return account;
};

/** Another window imports a private key, which only the vault holds. */
const importElsewhere = async (keyByte: string): Promise<Account> => {
  const { selected } = await createService().mutateWallet(async wallet => ({
    selected: await addKey(wallet, keyByte),
  }));
  return selected as Account;
};

const removeElsewhere = (accountId: string): Promise<unknown> =>
  createService().mutateWallet((wallet) => {
    wallet.removeAccount(wallet.accounts.find(({ id }) => id === accountId)!);
    return {};
  });

/** The window that shows the screen, with `current` selected as it sees it now. */
let own: TestWindow;
let view: ReturnType<typeof render>;
const screenTree = (): React.ReactElement => (
  <Provider store={jotai}>
    <ThemeProvider theme={{ neutral: { a: '#000' } } as never}>
      <RemoveAccount />
    </ThemeProvider>
  </Provider>
);
const openScreen = async (current: (accounts: Account[]) => Account): Promise<void> => {
  own = await openWindow();
  const service = own.service;
  mocks.wallet = own.wallet();
  mocks.currentAccount = current(own.wallet().accounts);
  service.setWalletListener((wallet) => {
    mocks.wallet = wallet;
  });
  const stub = { clear: async (): Promise<boolean> => true };
  mocks.context = {
    walletService: service,
    sessionRepository: { remove: async () => undefined, clear: async () => undefined },
    accountService: { ...stub, deleteAccountNames: async () => true },
    addressBookService: stub,
    chainService: stub,
    establishService: stub,
    establishAtomOneService: stub,
    tokenService: stub,
  };
  view = render(screenTree());
};

const clickRemove = (): void => {
  fireEvent.click(screen.getByRole('button'));
};
const navigated = (): Promise<void> =>
  vi.waitFor(() => expect(mocks.navigate).toHaveBeenCalled(), { timeout: 30_000 });
const alerted = (text: string): Promise<void> =>
  vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(text), { timeout: 30_000 });

beforeEach(async () => {
  // jsdom's TextEncoder returns arrays of another realm, which libsodium refuses.
  vi.stubGlobal('TextEncoder', class {
    encode(value: string): Uint8Array {
      return new Uint8Array(Buffer.from(value));
    }
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  local = await setUpWindows();
  jotai = createStore();
  mocks.navigate.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  tearDownWindows();
});

describe('removing an account in a window that has an older wallet', () => {
  it('keeps the account another window added', async () => {
    const imported = await importElsewhere('11');
    await openScreen(accounts => accounts[1]);
    const other = await importElsewhere('22');

    clickRemove();
    await navigated();

    const ids = await storedIds();
    expect(ids).toContain(other.id);
    expect(ids).not.toContain(imported.id);
  });

  it('does not bring back the account another window removed', async () => {
    const first = await importElsewhere('11');
    const second = await importElsewhere('22');
    await openScreen(accounts => accounts[2]);
    await removeElsewhere(first.id);

    clickRemove();
    await navigated();

    expect(await storedIds()).not.toContain(first.id);
    expect(await storedIds()).not.toContain(second.id);
  });

  it('removes nothing else when the account is already gone', async () => {
    const imported = await importElsewhere('11');
    await openScreen(accounts => accounts[1]);
    await removeElsewhere(imported.id);
    const before = storedData().SERIALIZED;

    clickRemove();
    await navigated();

    expect(storedData().SERIALIZED).toBe(before);
    expect((mocks.currentAccount as Account).id).toBe((await storedIds())[0]);
  });
});

describe('removing the only account', () => {
  it('resets the wallet when the storage agrees', async () => {
    await openScreen(accounts => accounts[0]);

    clickRemove();
    await navigated();

    expect(isStored()).toBe(false);
  });

  it('keeps the wallet when another window has added an account', async () => {
    await openScreen(accounts => accounts[0]);
    const other = await importElsewhere('11');

    clickRemove();
    await alerted(LIST_CHANGED);

    expect(await storedIds()).toContain(other.id);
    expect(await storedIds()).toHaveLength(2);
    expect((mocks.wallet as Wallet).accounts).toHaveLength(2);
  });

  it('removes the account it was opened for on a second try', async () => {
    await openScreen(accounts => accounts[0]);
    const shown = mocks.currentAccount as Account;
    const other = await importElsewhere('11');
    clickRemove();
    await alerted(LIST_CHANGED);

    clickRemove();
    await navigated();

    expect(await storedIds()).toEqual([other.id]);
    expect(shown.id).not.toBe(other.id);
  });

  it('removes nothing when the current account has changed since the screen opened', async () => {
    await openScreen(accounts => accounts[0]);
    const other = await importElsewhere('11');
    clickRemove();
    await alerted(LIST_CHANGED);
    // Reading the wallet again selects the stored current account.
    mocks.currentAccount = (mocks.wallet as Wallet).accounts.find(({ id }) => id === other.id);
    view.rerender(screenTree());
    const before = storedData().SERIALIZED;

    clickRemove();
    await navigated();

    expect(mocks.navigate).toHaveBeenCalledWith(RoutePath.Wallet);
    expect(storedData().SERIALIZED).toBe(before);
    expect(await storedIds()).toHaveLength(2);
  });

  it('asks again when the other accounts were removed elsewhere', async () => {
    const imported = await importElsewhere('11');
    await openScreen(accounts => accounts[0]);
    await removeElsewhere(imported.id);
    const before = storedData().SERIALIZED;

    clickRemove();
    await alerted(LIST_CHANGED);
    expect(storedData().SERIALIZED).toBe(before);

    clickRemove();
    await navigated();
    expect(isStored()).toBe(false);
  });

  it('keeps an account added between the check and the reset', async () => {
    await openScreen(accounts => accounts[0]);
    const removeAccount = own.service.removeAccount;
    let other: Account | undefined;
    own.service.removeAccount = async (...args): ReturnType<typeof removeAccount> => {
      const result = await removeAccount(...args);
      other = await importElsewhere('11');
      return result;
    };

    clickRemove();
    await alerted(LIST_CHANGED);

    expect(await storedIds()).toContain(other!.id);
    expect(jotai.get(WalletState.resetStatus)).toBe('NONE');
  });

  /** A first try that removes nothing, so that another window can still save. */
  const failToReset = async (): Promise<void> => {
    await openScreen(accounts => accounts[0]);
    const steps = ['deleteSerializedWallet', 'deleteWalletPassword', 'deleteKdfSalt'] as const;
    const spies = steps.map(step =>
      vi.spyOn(own.repository, step).mockRejectedValueOnce(new Error('quota')));
    clickRemove();
    await alerted('Could not reset the wallet. Please try again.');
    spies.forEach(spy => spy.mockRestore());
    expect(isStored()).toBe(true);
  };

  it('keeps the wallet on a retry when another window has added an account since', async () => {
    await failToReset();
    const other = await importElsewhere('11');

    clickRemove();
    await alerted(LIST_CHANGED);

    expect(await storedIds()).toContain(other.id);
  });

  it('completes the reset on a retry', async () => {
    await failToReset();

    clickRemove();
    await navigated();

    expect(isStored()).toBe(false);
  });

  it('completes the reset on a retry when only the password could be removed', async () => {
    await openScreen(accounts => accounts[0]);
    const steps = ['deleteSerializedWallet', 'deleteKdfSalt'] as const;
    const spies = steps.map(step =>
      vi.spyOn(own.repository, step).mockRejectedValueOnce(new Error('quota')));
    clickRemove();
    await alerted('Could not reset the wallet. Please try again.');
    spies.forEach(spy => spy.mockRestore());
    expect(isStored()).toBe(true);
    expect(await own.service.isLocked()).toBe(true);

    clickRemove();
    await navigated();

    expect(isStored()).toBe(false);
  });

  it('completes the reset on a retry when only the vault is left', async () => {
    await openScreen(accounts => accounts[0]);
    vi.spyOn(own.repository, 'deleteSerializedWallet').mockRejectedValueOnce(new Error('quota'));
    clickRemove();
    await alerted('Could not reset the wallet. Please try again.');
    expect(isStored()).toBe(true);
    expect(storedData().KDF_SALT).toBeFalsy();

    clickRemove();
    await navigated();

    expect(isStored()).toBe(false);
  });
});
