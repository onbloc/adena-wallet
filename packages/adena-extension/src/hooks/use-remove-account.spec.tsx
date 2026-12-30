import { addAiConsent, getAiSettings } from '@common/ai/ai-settings';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import { WalletRepository } from '@repositories/wallet';
import { WalletService } from '@services/wallet/wallet';
import { renderHook } from '@testing-library/react';
import { Account, AdenaWallet } from 'adena-module';

import { useRemoveAccount } from './use-remove-account';

const mocks = vi.hoisted(() => ({
  accounts: [] as { id: string }[],
  service: null as unknown,
  updateSerializedWallet: vi.fn(async (): Promise<boolean> => true),
}));

vi.mock('@hooks/use-sessions', () => ({ SESSIONS_QUERY_KEY: 'sessions' }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: (): unknown => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('./use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ showCurrentAccount: vi.fn() }),
}));
vi.mock('./use-context', () => ({
  useAdenaContext: (): unknown => ({
    walletService: mocks.service,
    sessionRepository: { remove: vi.fn(async () => undefined) },
  }),
  useWalletContext: (): unknown => ({ wallet: { accounts: mocks.accounts } }),
}));

const account = (id: string, address: string, type = 'HD_WALLET'): Account => ({
  id,
  type,
  getAddress: async (prefix: string) => `${prefix}1${address}`,
  getMasterAddress: () => `g1${address}`,
}) as unknown as Account;

/** The real save path, over a stored wallet of `mocks.accounts`. */
const createService = (): WalletService => {
  const service = new WalletService({
    reload: (): void => undefined,
    getWalletPassword: async () => 'password',
    getKdfSalt: async () => new Uint8Array(16),
    getWalletId: async () => null,
    getCurrentAccountId: async () => mocks.accounts[0]?.id ?? '',
    updateCurrentAccountId: async () => undefined,
    replaceCurrentAccountId: async () => undefined,
    updateSerializedWallet: mocks.updateSerializedWallet,
  } as unknown as WalletRepository);
  const wallet = {
    accounts: [...mocks.accounts],
    currentAccountId: '',
    removeAccount: (removed: { id: string }): void => {
      wallet.accounts = wallet.accounts.filter(({ id }) => id !== removed.id);
    },
    serialize: async (): Promise<string> => 'vault',
  };
  service.deserializeWallet = async (): Promise<AdenaWallet> => wallet as unknown as AdenaWallet;
  service.isLocked = async (): Promise<boolean> => false;
  return service;
};

const remove = async (removed: Account, ...remaining: Account[]): Promise<string> => {
  mocks.accounts = [removed, ...remaining];
  mocks.service = createService();
  return renderHook(() => useRemoveAccount()).result.current.removeAccount(removed);
};

const consents = async (): Promise<string[]> => (await getAiSettings()).consents;
const other = account('9', 'b');

describe('the AI consent of a removed account', () => {
  beforeEach(async () => {
    installFakeChrome();
    mocks.updateSerializedWallet.mockReset().mockResolvedValue(true);
    await addAiConsent('g1a');
    await addAiConsent('g1b');
  });

  afterEach(removeFakeChrome);

  it('is removed with the account, and no other', async () => {
    expect(await remove(account('1', 'a'), account('2', 'b'))).toBe('removed');
    expect(await consents()).toEqual(['g1b']);
  });

  it.each(['PRIVATE_KEY', 'LEDGER'])('stays while a %s account has the same address', async (type) => {
    await remove(account('1', 'a'), account('2', 'a', type), other);
    expect(await consents()).toEqual(['g1a', 'g1b']);
  });

  // None of these can use the AI, so they do not hold the agreement.
  it.each(['SESSION', 'AIRGAP', 'MULTISIG'])('goes when only a %s account is left with the address', async (type) => {
    await remove(account('1', 'a'), account('2', 'a', type), other);
    expect(await consents()).toEqual(['g1b']);
  });

  it('stays when a session of an account that is kept is removed', async () => {
    await remove(account('1', 'a', 'SESSION'), account('2', 'a'), other);
    expect(await consents()).toEqual(['g1a', 'g1b']);
  });

  it('stays when the wallet could not be saved', async () => {
    mocks.updateSerializedWallet.mockRejectedValue(new Error('quota'));
    await expect(remove(account('1', 'a'), account('2', 'b'))).rejects.toThrow('quota');
    expect(await consents()).toEqual(['g1a', 'g1b']);
  });

  it('does not hold up the removal when it cannot be written', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota'));
    expect(await remove(account('1', 'a'), account('2', 'b'))).toBe('removed');
    vi.restoreAllMocks();
  });
});
