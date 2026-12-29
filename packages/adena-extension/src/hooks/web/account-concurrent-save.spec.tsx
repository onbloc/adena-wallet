import useSetupAirgapScreen from '@hooks/web/setup-airgap/use-setup-airgap-screen';
import useAccountAddScreen from '@hooks/web/use-account-add-screen';
import useAccountImportScreen from '@hooks/web/use-account-import-screen';
import useWalletCreateScreen from '@hooks/web/use-wallet-create-screen';
import {
  openWindow,
  setUpWindows,
  storedWallet,
  tearDownWindows,
  TestWindow,
} from '@services/wallet/testing/two-windows';
import { act, renderHook } from '@testing-library/react';
import { RoutePath } from '@types';
import { toBech32 } from 'adena-module';

const mocks = vi.hoisted(() => ({
  window: null as unknown,
  navigate: vi.fn(),
  changeCurrentAccount: vi.fn(async () => true),
  showCurrentAccount: vi.fn(),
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
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: (): unknown => ({ walletService: (mocks.window as TestWindow).service }),
  useWalletContext: (): unknown => ({ wallet: (mocks.window as TestWindow).wallet() }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({
    changeCurrentAccount: mocks.changeCurrentAccount,
    showCurrentAccount: mocks.showCurrentAccount,
  }),
}));
vi.mock('@hooks/use-app-navigate', () => ({
  default: (): unknown => ({ navigate: mocks.navigate, params: { doneQuestionnaire: true } }),
}));
vi.mock('@hooks/use-chain', () => ({ useChain: (): unknown => ({ bech32Prefix: 'g' }) }));
vi.mock('@hooks/use-wallet', () => ({
  useWallet: (): unknown => ({ hasHDWallet: true, existWallet: true }),
}));
vi.mock('@hooks/use-load-accounts', () => ({ useLoadAccounts: (): unknown => ({ accounts: [] }) }));
vi.mock('@hooks/web/use-questionnaire', () => ({
  default: (): unknown => ({ ableToSkipQuestionnaire: true }),
}));
vi.mock('@hooks/wallet/broadcast-transaction/use-indicator-step', () => ({
  default: (): unknown => ({ stepNo: 0, stepLength: 1 }),
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const PRIVATE_KEY = '11'.repeat(32);
const SEED_PHRASE
  = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const ADDRESS = toBech32('g', new Uint8Array(20).fill(7));
const DONE = { timeout: 30_000 };

const hdPaths = async (): Promise<number[]> =>
  (await storedWallet()).accounts.map(account => account.toData().hdPath as number);

/** Makes `window` the one the next rendered screen runs in. */
const show = (window: TestWindow): void => {
  mocks.window = window;
};

const addAccountIn = (window: TestWindow): Promise<void> => {
  show(window);
  return renderHook(() => useAccountAddScreen()).result.current.addAccount();
};

const importKeyIn = async (window: TestWindow): Promise<() => { errMsg: string; step: string }> => {
  show(window);
  const { result } = renderHook(() => useAccountImportScreen({ wallet: window.wallet() }));
  act(() => {
    result.current.setInputType('pKey');
    result.current.updateInputValue(PRIVATE_KEY);
  });
  await act(async () => {
    result.current.onClickNext();
    // A second click before the screen changes.
    result.current.onClickNext();
  });
  await vi.waitFor(() => {
    if (!mocks.navigate.mock.calls.length && !result.current.errMsg) throw new Error('not done');
  }, DONE);
  return () => result.current;
};

/** Imports the account at `index` of the seed phrase, as the two import steps do. */
const importSeedAccountIn = async (
  window: TestWindow,
  index: number,
): Promise<() => { errMsg: string; step: string; selectedAddresses: string[] }> => {
  show(window);
  const { result } = renderHook(() => useAccountImportScreen({ wallet: window.wallet() }));
  act(() => {
    result.current.updateInputValue(SEED_PHRASE);
  });
  await act(async () => {
    result.current.onClickNext();
  });
  await vi.waitFor(() => expect(result.current.step).toBe('SELECT_ACCOUNT'), DONE);
  const address = await result.current.loadedAccounts[index].getAddress('g');
  act(() => {
    result.current.selectAccount(address);
  });
  await act(async () => {
    await result.current.submitSelectedAccounts(null);
  });
  return () => result.current;
};

const syncAddressIn = async (window: TestWindow): Promise<() => { errorMessage: string | null; setupAirgapState: string }> => {
  show(window);
  const { result } = renderHook(() => useSetupAirgapScreen());
  act(() => {
    result.current.changeAddress(ADDRESS);
  });
  await act(async () => {
    await result.current.addAccount();
  });
  return () => result.current;
};

beforeEach(async () => {
  // jsdom's TextEncoder returns arrays of another realm, which libsodium refuses.
  vi.stubGlobal('TextEncoder', class {
    encode(value: string): Uint8Array {
      return new Uint8Array(Buffer.from(value));
    }
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  mocks.navigate.mockClear();
  mocks.showCurrentAccount.mockClear();
  mocks.changeCurrentAccount.mockReset().mockResolvedValue(true);
  await setUpWindows();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  tearDownWindows();
});

describe('adding accounts in two windows', () => {
  it('keeps the account each window adds', async () => {
    const [first, second] = [await openWindow(), await openWindow()];

    await addAccountIn(first);
    await addAccountIn(second);

    expect(await hdPaths()).toEqual([0, 1, 2]);
  });

  it('adds one account when the screen asks twice at once', async () => {
    show(await openWindow());
    const { result } = renderHook(() => useAccountAddScreen());

    await Promise.all([result.current.addAccount(), result.current.addAccount()]);

    expect(await hdPaths()).toEqual([0, 1]);
  });

  it('imports a private key without dropping the account another window added', async () => {
    const [stale, other] = [await openWindow(), await openWindow()];
    await addAccountIn(other);
    mocks.navigate.mockClear();

    await importKeyIn(stale);

    const names = (await storedWallet()).accounts.map(account => account.name);
    expect(names).toEqual(['Account 1', 'Account 2', 'Account 3']);
  });

  it('tells a stale window that the key is already registered', async () => {
    const [first, stale] = [await openWindow(), await openWindow()];
    await importKeyIn(first);
    mocks.navigate.mockClear();

    const screen = await importKeyIn(stale);

    expect(screen()).toMatchObject({ errMsg: 'Private key already registered', step: 'SET_MNEMONIC' });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('reuses the seed phrase another window imported', async () => {
    const [first, stale] = [await openWindow(), await openWindow()];
    await importSeedAccountIn(first, 0);

    await importSeedAccountIn(stale, 1);

    const { accounts, keyrings } = await storedWallet();
    expect(keyrings).toHaveLength(2);
    expect(accounts).toHaveLength(3);
    expect(accounts[2].keyringId).toBe(accounts[1].keyringId);
  });

  it('says that the accounts were added already when another window added them all', async () => {
    const [first, stale] = [await openWindow(), await openWindow()];
    await importSeedAccountIn(first, 0);
    mocks.navigate.mockClear();

    const screen = await importSeedAccountIn(stale, 0);

    expect(screen()).toMatchObject({ errMsg: 'Account already exists', step: 'SET_MNEMONIC', selectedAddresses: [] });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('returns to the address input for an address another window synced', async () => {
    const [first, stale] = [await openWindow(), await openWindow()];
    await syncAddressIn(first);
    mocks.navigate.mockClear();

    const screen = await syncAddressIn(stale);

    expect(screen()).toMatchObject({
      errorMessage: 'Address already synced',
      setupAirgapState: 'ENTER_ADDRESS',
    });
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('adds a new seed phrase once when asked twice', async () => {
    show(await openWindow());
    const { result } = renderHook(() => useWalletCreateScreen());
    await act(async () => {
      result.current.onClickNext();
    });

    await act(async () => {
      result.current.onClickNext();
      result.current.onClickNext();
    });
    await vi.waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(2), DONE);

    expect((await storedWallet()).accounts).toHaveLength(2);
  });

  it('does not report a saved account as failed when the account id cannot be written again', async () => {
    mocks.changeCurrentAccount.mockRejectedValue(new Error('quota'));

    await addAccountIn(await openWindow());

    const added = (await storedWallet()).accounts[1];
    expect(mocks.navigate).toHaveBeenCalledWith(RoutePath.WebAccountAddedComplete);
    expect(mocks.showCurrentAccount).toHaveBeenCalledWith(expect.objectContaining({ id: added.id }));
  });
});
