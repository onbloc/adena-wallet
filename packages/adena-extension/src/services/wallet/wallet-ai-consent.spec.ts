import { addAiConsent, getAiSettings } from '@common/ai/ai-settings';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { WalletRepository } from '@repositories/wallet';
import { Account, AdenaWallet } from 'adena-module';

import { WalletService } from './wallet';

const account = (id: string, address: string, type = 'HD_WALLET'): Account => ({
  id,
  type,
  getAddress: async (prefix: string) => `${prefix}1${address}`,
  getMasterAddress: () => `g1${address}`,
}) as unknown as Account;

const save = vi.fn(async (): Promise<boolean> => true);

/** Saves `added` on top of a stored wallet of `stored`. */
const add = (stored: Account[], added: Account[]): Promise<unknown> => {
  const service = new WalletService({
    reload: (): void => undefined,
    getWalletPassword: async () => 'password',
    getKdfSalt: async () => new Uint8Array(16),
    getWalletId: async () => null,
    getCurrentAccountId: async () => stored[0].id,
    updateSerializedWallet: save,
  } as unknown as WalletRepository);
  const accounts = [...stored];
  service.deserializeWallet = async (): Promise<AdenaWallet> =>
    ({ accounts, serialize: async () => 'vault' }) as unknown as AdenaWallet;
  return service.mutateWallet(() => {
    accounts.push(...added);
    return {};
  });
};

const consents = async (): Promise<string[]> => (await getAiSettings()).consents;

describe('AI consent of an added account', () => {
  beforeEach(async () => {
    installFakeChrome();
    save.mockClear();
    await addAiConsent('g1a');
    await addAiConsent('g1b');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeFakeChrome();
  });

  // What is left when removing the consent with its account failed.
  it('is asked again when the consent of its address was left behind', async () => {
    await add([account('2', 'b')], [account('1', 'a')]);
    expect(await consents()).toEqual(['g1b']);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('stays for an address the wallet already has', async () => {
    await add([account('1', 'a'), account('2', 'b')], [account('3', 'a')]);
    expect(await consents()).toEqual(['g1a', 'g1b']);
  });

  it('keeps the account out while the leftover consent cannot be removed', async () => {
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota'));
    await expect(add([account('2', 'b')], [account('1', 'a')])).rejects.toThrow('quota');
    expect(save).not.toHaveBeenCalled();
  });

  // The session is already on chain when its account is saved.
  it.each([
    ['a session account of that address', [account('3', 'a', 'SESSION')]],
    ['an account of another address', [account('3', 'c')]],
    ['no account', []],
  ])('does not hold up a save that adds %s', async (_name, added) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota'));
    await add([account('2', 'b')], added);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
