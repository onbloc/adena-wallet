// @vitest-environment node
import { GnoProvider } from '@common/provider/gno/gno-provider';
import { Wallet as Tm2Wallet } from '@gnolang/tm2-js-client';
import { NetworkMetainfo } from '@types';
import {
  ChainRegistry,
  fromHex,
  MultisigConfig,
  publicKeyToAddress,
  SeedAccount,
  toBase64,
  toBech32,
} from 'adena-module';

import {
  createService,
  createWallet,
  deliverChangeEvents,
  openWindow,
  setUpWindows,
  storedWallet,
  tearDownWindows,
  TestWindow,
} from './testing/two-windows';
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
    expect(await other.service.changePassword('New-password-2')).toBe(true);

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
});
