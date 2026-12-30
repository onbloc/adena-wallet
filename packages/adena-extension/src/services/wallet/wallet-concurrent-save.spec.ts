// @vitest-environment node
import { addAiConsent, AI_CONSENT_STORAGE_KEY, getAiSettings } from '@common/ai/ai-settings';
import { GnoProvider } from '@common/provider/gno/gno-provider';
import { ChromeLocalStorage } from '@common/storage/chrome-local-storage';
import { StorageManager } from '@common/storage/storage-manager';
import { withPasswordLock } from '@common/utils/password-lock';
import { Wallet as Tm2Wallet } from '@gnolang/tm2-js-client';
import { WalletAccountRepository } from '@repositories/wallet';
import { NetworkMetainfo } from '@types';
import {
  Account,
  AdenaWallet,
  ChainRegistry,
  fromHex,
  isSessionAccount,
  MultisigConfig,
  PrivateKeyKeyring,
  publicKeyToAddress,
  SeedAccount,
  SingleAccount,
  toBase64,
  toBech32,
} from 'adena-module';

import {
  createService,
  createWallet,
  deliverChangeEvents,
  MNEMONIC,
  openWindow,
  PASSWORD,
  setUpWindows,
  storedWallet,
  tearDownWindows,
  TestWindow,
} from './testing/two-windows';
import { WalletAccountService } from './wallet-account';
import { WalletSessionService } from './wallet-session';

vi.mock('@common/utils/crypto-utils', () => ({
  encryptPassword: async (password: string): Promise<object> => ({
    encryptedKey: 'iv',
    encryptedPassword: Buffer.from(password).toString('base64'),
  }),
  decryptPassword: async (_iv: string, encrypted: string): Promise<string> =>
    Buffer.from(encrypted, 'base64').toString(),
  clearInMemoryKey: async (): Promise<void> => undefined,
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let local: Map<string, unknown>;

const storedData = (): Record<string, string> => JSON.parse(local.get('ADENA_DATA') as string).data;

const addMultisig = async ({ service }: TestWindow, seed: number): Promise<unknown> => {
  const addressBytes = new Uint8Array(20).fill(seed);
  const address = toBech32('g', addressBytes);
  return service.addMultisigAccount(
    new Uint8Array(33).fill(seed),
    addressBytes,
    { signers: [], threshold: 1 } as unknown as MultisigConfig,
    address,
    [{ address, publicKey: { '@type': '/tm.PubKeySecp256k1', value: 'AA==' } }],
  );
};

/** Adds the next account of the first seed phrase, as the add screen does. */
const addSeedAccount = ({ service }: TestWindow): Promise<unknown> =>
  service.mutateWallet(async (wallet) => {
    const keyring = wallet.defaultHDWalletKeyring!;
    const account = await SeedAccount.createBy(
      keyring,
      wallet.nextAccountName,
      wallet.getNextHDPathBy(keyring),
      wallet.getNextAccountIndexBy(keyring),
    );
    wallet.addAccount(account);
    return { selected: account };
  });

const hdPaths = async (): Promise<number[]> =>
  (await storedWallet()).accounts.map(account => account.toData().hdPath as number);

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  local = await setUpWindows();
});

afterEach(() => {
  vi.restoreAllMocks();
  tearDownWindows();
});

describe('WalletService.mutateWallet with two windows', () => {
  it('derives a different account in each window that adds at the same time', async () => {
    const [first, second] = [await openWindow(), await openWindow()];

    await Promise.all([addSeedAccount(first), addSeedAccount(second)]);

    expect(await hdPaths()).toEqual([0, 1, 2]);
  });

  it('keeps both multisig accounts added at the same time', async () => {
    const [first, second] = [await openWindow(), await openWindow()];

    await Promise.all([addMultisig(first, 2), addMultisig(second, 3)]);

    const names = (await storedWallet()).accounts.map(account => account.name);
    expect(names).toEqual(['Account 1', 'Multisig 1', 'Multisig 2']);
  });

  it('refuses a multisig account that another window added', async () => {
    const [first, second] = [await openWindow(), await openWindow()];
    await addMultisig(first, 2);

    await expect(addMultisig(second, 2)).rejects.toThrow('already exists');
    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('shows the saved wallet and stores the current account with it', async () => {
    const [first, second] = [await openWindow(), await openWindow()];
    await addSeedAccount(first);

    await addSeedAccount(second);

    const stored = await storedWallet();
    expect(second.wallet().accounts.map(account => account.id))
      .toEqual(stored.accounts.map(account => account.id));
    expect(storedData().CURRENT_ACCOUNT_ID).toBe(stored.accounts[2].id);
    expect(second.wallet().currentAccount.id).toBe(stored.accounts[2].id);
  });

  it('writes nothing for a rejected change', async () => {
    const window = await openWindow();
    const before = local.get('ADENA_DATA');

    await window.service.mutateWallet<'no'>(() => ({ rejected: 'no' }));

    expect(local.get('ADENA_DATA')).toBe(before);
  });

  it('undoes what the change stored elsewhere when the wallet cannot be written', async () => {
    const window = await openWindow();
    const revert = vi.fn(async () => undefined);
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota'));

    await expect(window.service.mutateWallet(() => ({ revert }))).rejects.toThrow('quota');
    expect(revert).toHaveBeenCalledTimes(1);
  });

  it('writes nothing after another window locked the wallet', async () => {
    const [stale, other] = [await openWindow(), await openWindow()];
    await other.service.lockWallet();
    const before = local.get('ADENA_DATA');

    await expect(addSeedAccount(stale)).rejects.toThrow();
    expect(local.get('ADENA_DATA')).toBe(before);
  });

  it('does not put the wallet back into a window when it is locked during the save', async () => {
    const window = await openWindow();
    const shown = window.wallet();
    const { updateSerializedWallet } = window.repository;
    window.repository.updateSerializedWallet = async (serialized: string): Promise<boolean> => {
      await updateSerializedWallet(serialized);
      await window.repository.deleteWalletPassword();
      return true;
    };

    await window.service.mutateWallet(() => ({}));

    expect(window.wallet()).toBe(shown);
  });

  it('saves under the password another window changed to', async () => {
    const [stale, other] = [await openWindow(), await openWindow()];
    expect(await other.service.changePassword(PASSWORD, 'New-password-2')).toBe(true);

    await addSeedAccount(stale);

    await expect(createService().deserializeWallet('New-password-2'))
      .resolves.toMatchObject({ accounts: { length: 2 } });
  });

  it('refuses a window whose wallet was reset and replaced', async () => {
    const stale = await openWindow();
    await createService().clear();
    await createWallet();
    const before = local.get('ADENA_DATA');

    await expect(addMultisig(stale, 2)).rejects.toThrow('The wallet has changed');
    expect(local.get('ADENA_DATA')).toBe(before);
  });

  it('keeps refusing it after the window was locked', async () => {
    const stale = await openWindow();
    await stale.service.lockWallet();
    await createService().clear();
    await createWallet();

    await expect(addMultisig(stale, 2)).rejects.toThrow('The wallet has changed');
  });

  it('accepts a window that has taken up the new wallet', async () => {
    const window = await openWindow();
    await createService().clear();
    await createWallet();
    deliverChangeEvents();
    const reopened = await window.service.loadWallet();
    window.service.setCurrentWalletResolver(() => reopened);

    await addSeedAccount(window);

    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('accepts a window that first loads a wallet set up after it opened', async () => {
    await createService().clear();
    const service = createService();
    await createWallet();
    const created = await service.loadWallet();
    service.setCurrentWalletResolver(() => created);

    await addSeedAccount({ service } as TestWindow);

    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('accepts a window that set up a new wallet after a reset elsewhere', async () => {
    const window = await openWindow();
    await createService().clear();
    const created = await AdenaWallet.createByMnemonic(MNEMONIC);
    await window.service.saveNewWallet(created, PASSWORD);
    window.service.setCurrentWalletResolver(() => created);

    await addSeedAccount(window);

    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('does not set up a wallet over a stored one', async () => {
    await addSeedAccount(await openWindow());
    const before = local.get('ADENA_DATA');
    const created = await AdenaWallet.createByMnemonic(MNEMONIC);

    await expect(createService().saveNewWallet(created, 'New-password-2')).rejects.toThrow();

    expect(local.get('ADENA_DATA')).toBe(before);
    expect((await storedWallet()).accounts).toHaveLength(2);
  });
});

describe('restoring from a seed phrase over a stored wallet', () => {
  const restore = (service = createService()): Promise<AdenaWallet> =>
    service.createWallet({ mnemonic: MNEMONIC, password: 'New-password-2' });
  const restored = (): Promise<AdenaWallet> => createService().deserializeWallet('New-password-2');

  /** As stored by a version whose wallets had no id. */
  const dropWalletId = (): void => {
    const stored = JSON.parse(local.get('ADENA_DATA') as string);
    delete stored.data.WALLET_ID;
    local.set('ADENA_DATA', JSON.stringify(stored));
  };

  it.each([
    ['', (): void => undefined],
    [' that was stored without an id', dropWalletId],
  ])('refuses a window that still shows the replaced wallet%s', async (_, prepare) => {
    prepare();
    const stale = await openWindow();
    await restore();
    const before = local.get('ADENA_DATA');

    await expect(addMultisig(stale, 2)).rejects.toThrow('The wallet has changed');
    await stale.service.lockWallet();
    await stale.repository.updateWalletPassword('New-password-2');
    await expect(addMultisig(stale, 2)).rejects.toThrow('The wallet has changed');

    expect(local.get('ADENA_DATA')).toBe(before);
  });

  it('refuses a wallet that was read while the restore was stored', async () => {
    const window = await openWindow();
    const { getSerializedWallet } = window.repository;
    vi.spyOn(window.repository, 'getSerializedWallet').mockImplementationOnce(async () => {
      await restore();
      window.repository.reload();
      return getSerializedWallet();
    });
    const read = await window.service.deserializeWallet('New-password-2');
    window.service.setCurrentWalletResolver(() => read);

    await expect(addMultisig(window, 2)).rejects.toThrow('The wallet has changed');
  });

  it('accepts the window that restored it', async () => {
    const window = await openWindow();
    const created = await restore(window.service);
    window.service.setCurrentWalletResolver(() => created);

    await addSeedAccount(window);

    expect((await restored()).accounts).toHaveLength(2);
  });

  it('keeps the wallet id through an account and a password change, and drops it on a reset', async () => {
    const window = await openWindow();
    const id = storedData().WALLET_ID;
    expect(id).toBeTruthy();

    await addSeedAccount(window);
    expect(await window.service.changePassword(PASSWORD, 'New-password-2')).toBe(true);
    expect(storedData().WALLET_ID).toBe(id);

    await restore();
    expect(storedData().WALLET_ID).toBeTruthy();
    expect(storedData().WALLET_ID).not.toBe(id);

    await createService().clear();
    expect(storedData().WALLET_ID).toBeFalsy();
  });

  it('takes a vault left without an id for the same wallet', async () => {
    const window = await openWindow();
    dropWalletId();

    await addSeedAccount(window);

    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  // What "Forgot password" and "Restore Wallet" do.
  it('replaces the wallet and keeps the salt other data is sealed with', async () => {
    await addSeedAccount(await openWindow());
    const salt = storedData().KDF_SALT;

    await restore();

    expect((await restored()).accounts).toHaveLength(1);
    expect(storedData().KDF_SALT).toBe(salt);
  });

  it('is not overwritten by a save another window has running', async () => {
    const window = await openWindow();
    const { serialize } = AdenaWallet.prototype;
    let restoring: Promise<unknown> | undefined;
    // The restore starts after the other window has sealed its wallet and before it writes.
    vi.spyOn(AdenaWallet.prototype, 'serialize').mockImplementationOnce(async function (
      this: AdenaWallet,
      password: string,
      salt: Uint8Array,
    ) {
      const sealed = await serialize.call(this, password, salt);
      restoring = restore();
      await Promise.race([restoring, new Promise(resolve => setTimeout(resolve, 2_000))]);
      return sealed;
    });

    await addSeedAccount(window);
    await restoring;

    expect((await restored()).accounts).toHaveLength(1);
  });
});

describe('removing an account from the stored wallet', () => {
  /** A stored wallet of three accounts, and the window that shows it. */
  const openWithThree = async (): Promise<{ window: TestWindow; ids: string[] }> => {
    const setUp = await openWindow();
    await addSeedAccount(setUp);
    await addSeedAccount(setUp);
    const window = await openWindow();
    return { window, ids: window.wallet().accounts.map(account => account.id) };
  };

  it('switches away from the account before the vault drops it', async () => {
    const { window, ids } = await openWithThree();
    const before = storedData().SERIALIZED;
    const set = vi.spyOn(chrome.storage.local, 'set');

    await window.service.removeAccount(ids[2], false);

    // So that the notifier can still tell which address a site saw before.
    const [first] = set.mock.calls.map(([items]) => JSON.parse((items as Record<string, string>).ADENA_DATA).data);
    expect(first).toMatchObject({ CURRENT_ACCOUNT_ID: ids[1], SERIALIZED: before });
  });

  it('keeps the account another window switched to', async () => {
    const { window, ids } = await openWithThree();
    await window.repository.updateCurrentAccountId(ids[0]);

    const { selected } = await window.service.removeAccount(ids[2], false);

    expect(selected?.id).toBe(ids[0]);
    expect(storedData().CURRENT_ACCOUNT_ID).toBe(ids[0]);
  });

  it('keeps an account another window selects while the vault is sealed', async () => {
    const { window, ids } = await openWithThree();
    const other = await openWindow();
    const { serialize } = AdenaWallet.prototype;
    vi.spyOn(AdenaWallet.prototype, 'serialize').mockImplementationOnce(async function (
      this: AdenaWallet,
      password: string,
      salt: Uint8Array,
    ) {
      // Switching accounts does not wait for a save.
      await other.repository.updateCurrentAccountId(ids[0]);
      return serialize.call(this, password, salt);
    });

    const { selected } = await window.service.removeAccount(ids[2], false);

    expect(storedData().CURRENT_ACCOUNT_ID).toBe(ids[0]);
    expect(selected?.id).toBe(ids[0]);
    expect((await storedWallet()).accounts.map(({ id }) => id)).toEqual([ids[0], ids[1]]);
  });

  it('keeps an account another window selects before the vault fails to be written', async () => {
    const { window, ids } = await openWithThree();
    const other = await openWindow();
    vi.spyOn(window.repository, 'updateSerializedWallet').mockImplementationOnce(async () => {
      await other.repository.updateCurrentAccountId(ids[0]);
      throw new Error('quota');
    });

    await expect(window.service.removeAccount(ids[2], false)).rejects.toThrow('quota');

    expect(storedData().CURRENT_ACCOUNT_ID).toBe(ids[0]);
    expect((await storedWallet()).accounts).toHaveLength(3);
  });

  it('cleans up after the removed account before another window can save', async () => {
    const { window, ids } = await openWithThree();
    const order: string[] = [];
    const { updateSerializedWallet } = window.repository;
    vi.spyOn(window.repository, 'updateSerializedWallet').mockImplementationOnce(async (...args) => {
      const written = await updateSerializedWallet(...args);
      // Another window that would import the account again waits for the lock.
      void withPasswordLock(async () => {
        order.push('other window');
      });
      return written;
    });

    await window.service.removeAccount(ids[2], false, async (removed, remaining) => {
      order.push(`cleanup ${removed.id} of ${remaining.length}`);
    });
    await withPasswordLock(async () => undefined);

    expect(order).toEqual([`cleanup ${ids[2]} of 2`, 'other window']);
  });

  it('keeps the account another window chooses, also the one the removal fell back to', async () => {
    const { window, ids } = await openWithThree();
    const accounts = new WalletAccountService(
      new WalletAccountRepository(new StorageManager(new ChromeLocalStorage())),
      null,
    );
    let switched: Promise<unknown> = Promise.resolve();
    vi.spyOn(window.repository, 'updateSerializedWallet').mockImplementationOnce(async () => {
      // The fallback for the removed current account, chosen in another window.
      switched = accounts.changeCurrentAccount({ id: ids[1] } as Account);
      await new Promise(resolve => setTimeout(resolve, 50));
      throw new Error('quota');
    });

    await expect(window.service.removeAccount(ids[2], false)).rejects.toThrow('quota');
    await switched;

    expect(storedData().CURRENT_ACCOUNT_ID).toBe(ids[1]);
  });

  /** How another window switches accounts. */
  const accountsOf = (window: TestWindow): WalletAccountService => new WalletAccountService(
    new WalletAccountRepository(new StorageManager(new ChromeLocalStorage())),
    null,
    window.service,
  );

  it('does not select an account that a running removal takes away', async () => {
    const { window, ids } = await openWithThree();
    const other = await openWindow();
    const { serialize } = AdenaWallet.prototype;
    let switched: Promise<boolean> = Promise.resolve(true);
    vi.spyOn(AdenaWallet.prototype, 'serialize').mockImplementationOnce(async function (
      this: AdenaWallet,
      password: string,
      salt: Uint8Array,
    ) {
      switched = accountsOf(other).changeCurrentAccount({ id: ids[2] } as Account);
      return serialize.call(this, password, salt);
    });

    await window.service.removeAccount(ids[2], false);

    await expect(switched).resolves.toBe(false);
    expect(storedData().CURRENT_ACCOUNT_ID).toBe(ids[1]);
  });

  it('selects an account of the wallet the window shows without reading it again', async () => {
    const { window, ids } = await openWithThree();
    const deserialize = vi.spyOn(AdenaWallet, 'deserialize');

    await expect(accountsOf(window).changeCurrentAccount({ id: ids[0] } as Account)).resolves.toBe(true);

    expect(storedData().CURRENT_ACCOUNT_ID).toBe(ids[0]);
    expect(deserialize).not.toHaveBeenCalled();
  });

  it('keeps the current account when the vault cannot be written', async () => {
    const { window, ids } = await openWithThree();
    const before = storedData().CURRENT_ACCOUNT_ID;
    vi.spyOn(window.repository, 'updateSerializedWallet').mockRejectedValue(new Error('quota'));

    await expect(window.service.removeAccount(ids[2], false)).rejects.toThrow('quota');

    expect(storedData().CURRENT_ACCOUNT_ID).toBe(before);
  });

  it('leaves the only account to a reset', async () => {
    const window = await openWindow();
    const before = local.get('ADENA_DATA');

    const { rejected } = await window.service.removeAccount(window.wallet().accounts[0].id, true);

    expect(rejected).toBe('last');
    expect(local.get('ADENA_DATA')).toBe(before);
  });
});

describe('AI consent on the save path', () => {
  const PRIVATE_KEY = '11'.repeat(32);
  let address: string;

  const importKey = (window: TestWindow, revert = async (): Promise<void> => undefined): Promise<unknown> =>
    window.service.mutateWallet(async (wallet) => {
      const keyring = await PrivateKeyKeyring.fromPrivateKeyStr(PRIVATE_KEY);
      const account = await SingleAccount.createBy(keyring, wallet.nextAccountName);
      wallet.addKeyring(keyring);
      wallet.addAccount(account);
      return { selected: account, revert };
    });

  beforeEach(async () => {
    const keyring = await PrivateKeyKeyring.fromPrivateKeyStr(PRIVATE_KEY);
    address = await (await SingleAccount.createBy(keyring, 'key')).getAddress('g');
    // Left behind by an account that is gone.
    await addAiConsent(address);
  });

  it('does not give an added account a consent that was left behind', async () => {
    await importKey(await openWindow());

    expect((await getAiSettings()).consents).toEqual([]);
  });

  it('drops the consent and the AI sign-in of an account removed elsewhere in the same save', async () => {
    const window = await openWindow();
    await importKey(window);
    await addAiConsent(address);
    const token = `ADENA_AI_TOKEN:gnoland-1|${address}|agent`;
    await chrome.storage.session.set({ [token]: { accessToken: 'token', expiresAt: Date.now() + 60_000 } });
    const removed = (await storedWallet()).accounts[1];

    await window.service.removeAccount(removed.id, false);

    expect((await getAiSettings()).consents).toEqual([]);
    expect((await chrome.storage.session.get(token))[token]).toBeUndefined();
  });

  it('adds nothing when the consent cannot be dropped', async () => {
    const window = await openWindow();
    const before = local.get('ADENA_DATA');
    const revert = vi.fn(async () => undefined);
    const set = chrome.storage.local.set.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'set').mockImplementation(async (items: object) => {
      if (AI_CONSENT_STORAGE_KEY in items) throw new Error('quota');
      return set(items as Record<string, unknown>);
    });

    await expect(importKey(window, revert)).rejects.toThrow('quota');

    expect(revert).toHaveBeenCalledTimes(1);
    expect(local.get('ADENA_DATA')).toBe(before);
  });
});

describe('importing one session in two windows', () => {
  const PRIV_KEY = '0000000000000000000000000000000000000000000000000000000000000001';
  const MASTER_ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
  const network = { chainId: 'dev', addressPrefix: 'g' } as NetworkMetainfo;

  const importSession = async (): Promise<{ sessionAddr: string; run: () => Promise<unknown> }> => {
    const tm2 = await Tm2Wallet.fromPrivateKey(fromHex(PRIV_KEY));
    const publicKey = await tm2.getSigner().getPublicKey();
    const sessionAddr = await publicKeyToAddress(publicKey, 'g');
    const record = {
      BaseSessionAccount: {
        BaseAccount: { address: sessionAddr, public_key: { value: toBase64(publicKey) } },
        expires_at: '0',
      },
    };
    const provider = { getSession: async () => record } as unknown as GnoProvider;
    const window = await openWindow();
    const service = new WalletSessionService(
      window.service,
      window.sessionRepository,
      provider,
      { getChainByChainId: () => ({ chainGroup: 'gno' }) } as unknown as ChainRegistry,
    );
    const preview = await service.previewSessionImport(PRIV_KEY, MASTER_ADDRESS, network);
    return {
      sessionAddr,
      run: () => service.commitSessionImports([preview], network, { [sessionAddr]: PRIV_KEY }),
    };
  };

  it('adds it once and keeps its metadata', async () => {
    const [first, second] = [await importSession(), await importSession()];

    const results = await Promise.allSettled([first.run(), second.run()]);

    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await storedWallet()).accounts).toHaveLength(2);
    expect(JSON.parse(storedData().SESSIONS)[first.sessionAddr]).toBeDefined();
  });

  // What the screen that created the session does when it finds it in the wallet.
  it('switches to the session another window has imported', async () => {
    const window = await openWindow();
    const master = window.wallet().accounts[0];
    await window.repository.updateCurrentAccountId(master.id);
    await (await importSession()).run();
    expect(storedData().CURRENT_ACCOUNT_ID).toBe(master.id);

    const { selected } = await window.service.mutateWallet(wallet => ({
      selected: wallet.accounts.find(isSessionAccount),
    }));

    expect(selected && isSessionAccount(selected)).toBe(true);
    expect(storedData().CURRENT_ACCOUNT_ID).toBe(selected?.id);
    expect(window.wallet().currentAccount.id).toBe(selected?.id);
  });
});
