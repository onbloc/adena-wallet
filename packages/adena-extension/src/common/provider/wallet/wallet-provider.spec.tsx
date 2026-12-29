import { addAiConsent, getAiSettings } from '@common/ai/ai-settings';
import { installFakeChrome, removeFakeChrome } from '@common/ai/testing/fake-chrome';
import {
  makeWalletExistsQueryKey,
  makeWalletLockedQueryKey,
} from '@common/constants/query-key.constant';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import { useWallet } from '@hooks/use-wallet';
import { WalletState } from '@states';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { Provider as JotaiProvider, useAtomValue } from 'jotai';
import type { JSX } from 'react';
import React, { PropsWithChildren } from 'react';
import type { Mock } from 'vitest';

import { WalletContext, WalletProvider } from './wallet-provider';

// Mocked wholesale rather than with `requireActual`: the real module reaches
// the provider barrel, which pulls @adena-wallet/sdk's social-wallet stack into
// jsdom and blows up on import.
vi.mock('@hooks/use-context', () => ({
  useAdenaContext: vi.fn(),
  // Read at render time: the provider module is still loading while this
  // factory runs, so its exports cannot be touched here.
  useWalletContext: (): unknown => React.useContext(WalletContext),
}));

vi.mock('../gno/gno-provider', () => ({
  GnoProvider: vi.fn().mockImplementation(function () {
    return {};
  }),
}));

const WALLET_SERVICE_ID = 'wallet-service-id';

const makeAdenaContext = (
  walletService: Record<string, unknown>,
  currentAccountId: string | null = null,
): Record<string, unknown> => ({
  // `setCurrentWalletResolver` is registered by the provider on mount, so every
  // walletService stub needs it even when the test does not care about it.
  walletService: { id: WALLET_SERVICE_ID, setCurrentWalletResolver: vi.fn(), ...walletService },
  accountService: {
    getCurrentAccountId: vi.fn().mockResolvedValue(currentAccountId),
    changeCurrentAccount: vi.fn().mockResolvedValue(true),
  },
  // An empty network list makes `initNetworkMetainfos` bail out early, so the
  // test only exercises the wallet half of the provider's bootstrap.
  chainService: { getNetworks: vi.fn().mockResolvedValue([]) },
  chainRegistry: { register: vi.fn(), getChain: (): unknown => ({ bech32Prefix: 'g' }) },
  tokenRegistry: { register: vi.fn() },
});

let initWallet: () => Promise<boolean>;
let updateWallet: (next: never) => Promise<boolean>;
let walletStatus: string;
let clearWallet: () => Promise<void>;
let lockedWallet: boolean | undefined;
let wallet: unknown;
let currentAccount: unknown;

const Probe = (): JSX.Element => {
  const context = useWalletContext();
  initWallet = context.initWallet;
  updateWallet = context.updateWallet;
  walletStatus = context.walletStatus;
  clearWallet = context.clearWallet;
  wallet = context.wallet;
  currentAccount = useAtomValue(WalletState.currentAccount);
  lockedWallet = useWallet().lockedWallet;
  return <div />;
};

// Mirrors the app-wide defaults in App/app-provider: the lock-state query is
// cached for 10s and never refetches on window focus, so the provider has to
// write the fresh value back itself.
const makeWrapper = (queryClient: QueryClient): React.FC<PropsWithChildren> => {
  const Wrapper = ({ children }: PropsWithChildren): JSX.Element => (
    <JotaiProvider>
      <QueryClientProvider client={queryClient}>
        <WalletProvider>{children}</WalletProvider>
      </QueryClientProvider>
    </JotaiProvider>
  );
  Wrapper.displayName = 'WalletProviderWrapper';
  return Wrapper;
};

describe('WalletProvider lock-state cache', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    initWallet = vi.fn();
    clearWallet = vi.fn();
    lockedWallet = undefined;
    wallet = undefined;
    currentAccount = undefined;
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 10_000, refetchOnWindowFocus: false, retry: false },
      },
    });
  });

  it('reports the wallet as unlocked right after an unlock, without waiting for a refetch', async () => {
    const isLocked = vi.fn().mockResolvedValue(true);
    const walletService = {
      existsWallet: vi.fn().mockResolvedValue(true),
      isLocked,
      loadWallet: vi
        .fn()
        .mockResolvedValue({ accounts: [], currentAccountId: null, hasHDWallet: () => false }),
    };
    (useAdenaContext as Mock).mockReturnValue(makeAdenaContext(walletService));

    const Wrapper = makeWrapper(queryClient);
    render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );

    await waitFor(() => expect(lockedWallet).toBe(true));

    // Auto-lock invalidates the query, so the cache holds `true` when the user
    // reaches the Login screen. Unlocking runs `initWallet` again.
    isLocked.mockResolvedValue(false);
    await act(async () => {
      await initWallet();
    });

    await waitFor(() => expect(lockedWallet).toBe(false));
  });

  it('keeps the cached lock state authoritative while the wallet is locked', async () => {
    const walletService = {
      existsWallet: vi.fn().mockResolvedValue(true),
      isLocked: vi.fn().mockResolvedValue(true),
      loadWallet: vi.fn(),
    };
    (useAdenaContext as Mock).mockReturnValue(makeAdenaContext(walletService));

    // Pre-seed a stale `false`, as if the wallet had been unlocked earlier.
    queryClient.setQueryData(makeWalletLockedQueryKey(WALLET_SERVICE_ID), false);

    const Wrapper = makeWrapper(queryClient);
    render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );

    await waitFor(() => expect(lockedWallet).toBe(true));
  });

  it('drops the in-memory wallet and current account when the wallet is cleared', async () => {
    const account = { id: 'account-1' };
    const walletService = {
      existsWallet: vi.fn().mockResolvedValue(true),
      isLocked: vi.fn().mockResolvedValue(false),
      loadWallet: vi.fn().mockResolvedValue({
        accounts: [account],
        currentAccountId: null,
        hasHDWallet: () => false,
      }),
    };
    (useAdenaContext as Mock).mockReturnValue(makeAdenaContext(walletService, account.id));

    const Wrapper = makeWrapper(queryClient);
    render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );

    await waitFor(() => expect(currentAccount).toEqual(account));
    expect(wallet).not.toBeNull();

    await act(async () => {
      await clearWallet();
    });

    expect(wallet).toBeNull();
    expect(currentAccount).toBeNull();
  });

  const renderWith = (walletService: Record<string, unknown>, accountId: string | null = null): void => {
    (useAdenaContext as Mock).mockReturnValue(makeAdenaContext(walletService, accountId));
    const Wrapper = makeWrapper(queryClient);
    render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );
  };

  const unlockedService = (overrides: Record<string, unknown>): Record<string, unknown> => ({
    existsWallet: vi.fn().mockResolvedValue(true),
    isLocked: vi.fn().mockResolvedValue(false),
    loadWallet: vi.fn().mockRejectedValue(new Error('FAILED_TO_LOAD')),
    ...overrides,
  });

  it('goes to login when the session password no longer opens the wallet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderWith(unlockedService({ loadWalletOrLock: vi.fn().mockResolvedValue(null) }));

    await waitFor(() => expect(walletStatus).toBe('LOGIN'));
    await waitFor(() => expect(lockedWallet).toBe(true));
    expect(wallet).toBeNull();
  });

  it('reports no wallet when it was removed while the load waited', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // A reset holds the password lock the second try waits for.
    const existsWallet = vi.fn().mockResolvedValue(true);
    const loadWalletOrLock = vi.fn(async () => {
      existsWallet.mockResolvedValue(false);
      return null;
    });
    renderWith(unlockedService({ existsWallet, loadWalletOrLock }));

    await waitFor(() => expect(walletStatus).toBe('CREATE'));
    expect(queryClient.getQueryData(makeWalletExistsQueryKey(WALLET_SERVICE_ID))).toBe(false);
  });

  it('uses the wallet that opens on the second try', async () => {
    const loaded = { accounts: [], currentAccountId: null, hasHDWallet: () => false };
    renderWith(unlockedService({ loadWalletOrLock: vi.fn().mockResolvedValue(loaded) }));

    await waitFor(() => expect(wallet).toBe(loaded));
    expect(lockedWallet).toBe(false);
  });

  it('does not lock over an error after the wallet was loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const loadWalletOrLock = vi.fn();
    const loaded = {
      accounts: [{ id: 'account-1' }],
      currentAccountId: null,
      hasHDWallet: () => false,
    };
    const context = makeAdenaContext(unlockedService({
      loadWallet: vi.fn().mockResolvedValue(loaded),
      loadWalletOrLock,
    }));
    (context.accountService as Record<string, unknown>).changeCurrentAccount = vi.fn().mockRejectedValue(new Error('no'));
    (useAdenaContext as Mock).mockReturnValue(context);
    const Wrapper = makeWrapper(queryClient);
    render(
      <Wrapper>
        <Probe />
      </Wrapper>,
    );

    await waitFor(() => expect(walletStatus).toBe('FAIL'));
    expect(loadWalletOrLock).not.toHaveBeenCalled();
  });

  describe('AI consent of an added account', () => {
    const account = (id: string, address: string): Record<string, unknown> =>
      ({ id, type: 'HD_WALLET', getAddress: async () => `g1${address}` });
    const walletOf = (...accounts: Record<string, unknown>[]): never =>
      ({ accounts, currentAccountId: null, hasHDWallet: () => false }) as never;
    const save = vi.fn(async () => undefined);
    const consents = async (): Promise<string[]> => (await getAiSettings()).consents;

    const open = async (...accounts: Record<string, unknown>[]): Promise<void> => {
      renderWith(unlockedService({ loadWallet: vi.fn().mockResolvedValue(walletOf(...accounts)), updateWallet: save }));
      await waitFor(() => expect(wallet).toBeTruthy());
    };

    beforeEach(async () => {
      installFakeChrome();
      save.mockClear();
      await addAiConsent('g1a');
      await addAiConsent('g1b');
    });

    afterEach(removeFakeChrome);

    // What is left when removing the consent with its account failed.
    it('is asked again when the consent of its address was left behind', async () => {
      await open(account('2', 'b'));
      await act(() => updateWallet(walletOf(account('2', 'b'), account('1', 'a'))));
      expect(await consents()).toEqual(['g1b']);
      expect(save).toHaveBeenCalledTimes(1);
    });

    it('stays for an address the wallet already has', async () => {
      await open(account('1', 'a'), account('2', 'b'));
      await act(() => updateWallet(walletOf(account('1', 'a'), account('2', 'b'), account('3', 'a'))));
      expect(await consents()).toEqual(['g1a', 'g1b']);
    });

    it('keeps the account out while the leftover consent cannot be removed', async () => {
      await open(account('2', 'b'));
      const before = wallet;
      vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota'));
      await expect(updateWallet(walletOf(account('2', 'b'), account('1', 'a')))).rejects.toThrow('quota');
      expect(save).not.toHaveBeenCalled();
      expect(wallet).toBe(before);
    });

    // The session is already on chain when its account is saved.
    it.each([
      ['a session account of that address', [{ ...account('3', 'a'), type: 'SESSION' }]],
      ['an account of another address', [account('3', 'c')]],
      ['no account', []],
    ])('does not hold up a save that adds %s', async (_name, added) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await open(account('2', 'b'));
      vi.spyOn(chrome.storage.local, 'set').mockRejectedValue(new Error('quota'));
      await act(() => updateWallet(walletOf(account('2', 'b'), ...added)));
      expect(save).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    });
  });
});
