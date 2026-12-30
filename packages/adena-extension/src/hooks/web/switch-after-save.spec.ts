import { act, renderHook } from '@testing-library/react';

import useSelectAccountScreen from './connect-ledger/use-select-account-screen';
import useSetupAirgapScreen from './setup-airgap/use-setup-airgap-screen';
import useAccountAddScreen from './use-account-add-screen';
import useAccountImportScreen from './use-account-import-screen';
import useWalletCreateScreen from './use-wallet-create-screen';

const mocks = vi.hoisted(() => {
  const account = (id: string, address: string): any => ({
    id,
    accountIndex: 0,
    changeIndex: 0,
    hdPath: Number(address.slice(1)) || 0,
    getAddress: async () => address,
    toData: () => ({ id, address }),
  });
  const makeWallet = (accounts: any[] = []): any => ({
    accounts,
    keyrings: [{ id: 'k1' }],
    lastAccountIndex: accounts.length,
    lastLedgerAccountIndex: 0,
    nextAccountName: 'Account',
    getNextAccountIndexBy: () => 1,
    getNextAccountNumberBy: () => 1,
    getNextHDPathBy: () => 1,
    clone(): any {
      return makeWallet([...this.accounts]);
    },
    addAccount(added: any): void {
      this.accounts.push(added);
    },
    addKeyring: vi.fn(),
    hasAddress: async () => false,
  });
  return {
    account,
    wallet: makeWallet(),
    makeWallet,
    mutateWallet: vi.fn(),
    saved: vi.fn(),
    showCurrentAccount: vi.fn(),
    writeCurrentAccount: vi.fn(),
  };
});

vi.mock('adena-module', () => ({
  AdenaWallet: { generateMnemonic: () => 'seed', createByAddress: vi.fn() },
  AdenaLedgerConnector: {
    openConnected: async () => ({ close: async () => undefined }),
    fromTransport: () => ({}),
  },
  AddressKeyring: { fromAddress: async () => ({ id: 'air' }) },
  AirgapAccount: { createBy: async () => mocks.account('air', 'g-air') },
  HDWalletKeyring: { fromMnemonic: async () => ({ id: 'hd' }) },
  LedgerKeyring: { fromLedger: async () => ({ id: 'ledger' }) },
  LedgerAccount: {
    createBy: async () => mocks.account('l1', 'g1'),
    fromData: (data: { id: string }) => data,
  },
  PrivateKeyKeyring: { fromPrivateKeyStr: async () => ({ id: 'pk' }) },
  SingleAccount: { createBy: async () => mocks.account('pk', 'g-pk') },
  SeedAccount: class SeedAccount {
    // An instance, because the import screen filters on the class.
    static async createBy(_keyring: unknown, _name: string, path: any): Promise<unknown> {
      const index = typeof path === 'number' ? path : path.addressIndex;
      return Object.assign(new SeedAccount(), mocks.account(`s${index}`, `g${index}`));
    }
  },
  deserializeAccount: (account: unknown) => account,
  isHDWalletKeyring: () => true,
  isAirgapAccount: () => false,
  arrayContentEquals: () => false,
  mnemonicToEntropy: vi.fn(),
  fromBech32: () => ({ prefix: 'g' }),
}));

vi.mock('@common/utils/timeout-utils', () => ({
  waitForRun: (run: () => Promise<unknown>) => run(),
}));
vi.mock('@hooks/use-app-navigate', () => ({
  __esModule: true,
  default: (): unknown => ({
    navigate: vi.fn(),
    params: {
      doneQuestionnaire: true,
      accounts: [mocks.account('l1', 'g1'), mocks.account('l2', 'g2')],
    },
  }),
}));
vi.mock('@hooks/use-chain', () => ({ useChain: (): unknown => ({ bech32Prefix: 'g' }) }));
vi.mock('@hooks/use-context', () => ({
  useWalletContext: (): unknown => ({ wallet: mocks.wallet }),
  useAdenaContext: (): unknown => ({
    accountService: { changeCurrentAccount: mocks.writeCurrentAccount },
    walletService: { loadWallet: async () => mocks.wallet, mutateWallet: mocks.mutateWallet },
  }),
}));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ showCurrentAccount: mocks.showCurrentAccount }),
}));
vi.mock('@hooks/use-load-accounts', () => ({ useLoadAccounts: (): unknown => ({ accounts: [] }) }));
vi.mock('@hooks/use-wallet', () => ({
  useWallet: (): unknown => ({ existWallet: true, hasHDWallet: true }),
}));
vi.mock('@hooks/wallet/broadcast-transaction/use-indicator-step', () => ({
  __esModule: true,
  default: (): unknown => ({}),
}));
vi.mock('./use-questionnaire', () => ({
  __esModule: true,
  default: (): unknown => ({ ableToSkipQuestionnaire: true }),
}));
// The same object every render: the Ledger screen recomputes its list when this changes.
vi.mock('@tanstack/react-query', () => {
  const result = { data: [] };
  return { useQuery: (): unknown => result };
});
vi.mock('@services/wallet/pending-wallet-store', () => ({ pendingWalletStore: { set: vi.fn() } }));

/** Each flow that adds accounts to an existing wallet, with the id that should end up current. */
const flows: [string, string, () => Promise<unknown>][] = [
  ['adding an account', 's1', async (): Promise<void> => {
    const { result } = renderHook(() => useAccountAddScreen());
    await act(() => result.current.addAccount());
  }],
  ['creating a seed phrase', 's0', async (): Promise<void> => {
    const { result } = renderHook(() => useWalletCreateScreen());
    act(() => result.current.setStep('VALIDATE_MNEMONIC'));
    await act(async () => result.current.onClickNext());
  }],
  ['importing a private key', 'pk', async (): Promise<void> => {
    const { result } = renderHook(() => useAccountImportScreen({ wallet: mocks.wallet }));
    act(() => result.current.setInputType('pKey'));
    act(() => result.current.updateInputValue('key'));
    await act(async () => result.current.onClickNext());
  }],
  ['importing several seed accounts', 's2', async (): Promise<void> => {
    const { result } = renderHook(() => useAccountImportScreen({ wallet: mocks.wallet }));
    act(() => result.current.updateInputValue('seed words'));
    await act(async () => result.current.onClickNext());
    act(() => result.current.selectAccount('g1'));
    act(() => result.current.selectAccount('g2'));
    await act(() => result.current.submitSelectedAccounts(null));
  }],
  ['adding an airgap account', 'air', async (): Promise<void> => {
    const { result } = renderHook(() => useSetupAirgapScreen());
    await act(() => result.current.addAccount());
  }],
  ['adding Ledger accounts', 'l2', async (): Promise<void> => {
    const { result } = renderHook(() => useSelectAccountScreen());
    act(() => result.current.onClickSelectButton('g1'));
    act(() => result.current.onClickSelectButton('g2'));
    await act(() => result.current.submitSelectedAccounts(null));
  }],
];

describe.each(flows)('%s', (name, currentId, run) => {
  // The Ledger tab never showed the account itself; the save stores it as current.
  const showsIt = name !== 'adding Ledger accounts';

  beforeEach(() => {
    mocks.wallet = mocks.makeWallet();
    mocks.saved.mockReset();
    mocks.showCurrentAccount.mockReset();
    mocks.writeCurrentAccount.mockReset();
    mocks.mutateWallet.mockReset().mockImplementation(async (edit) => {
      const decided = await edit(mocks.makeWallet([...mocks.wallet.accounts]));
      mocks.saved(decided.selected);
      return decided;
    });
  });

  it('stores the added account as current and shows it once saved', async () => {
    await run();

    await vi.waitFor(() => expect(mocks.saved).toHaveBeenCalledTimes(1));
    expect(mocks.saved.mock.calls[0][0].id).toBe(currentId);
    expect(mocks.writeCurrentAccount).not.toHaveBeenCalled();
    expect(mocks.showCurrentAccount).toHaveBeenCalledTimes(showsIt ? 1 : 0);
    if (showsIt) {
      expect(mocks.showCurrentAccount.mock.calls[0][0].id).toBe(currentId);
      expect(mocks.saved.mock.invocationCallOrder[0])
        .toBeLessThan(mocks.showCurrentAccount.mock.invocationCallOrder[0]);
    }
  });

  it('keeps the current account when the save fails', async () => {
    mocks.mutateWallet.mockRejectedValue(new Error('storage'));

    await run().catch(() => undefined);

    await vi.waitFor(() => expect(mocks.mutateWallet).toHaveBeenCalled());
    expect(mocks.showCurrentAccount).not.toHaveBeenCalled();
    expect(mocks.writeCurrentAccount).not.toHaveBeenCalled();
  });
});
