import { makeWalletExistsQueryKey, makeWalletLockedQueryKey } from '@common/constants/query-key.constant';
import theme from '@styles/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoutePath } from '@types';
import { Provider as JotaiProvider } from 'jotai';
import React, { PropsWithChildren, useState } from 'react';
import { ThemeProvider } from 'styled-components';

import App from './popup';

const ERROR_TEXT = 'Could not reset the wallet. Please try again.';
const RESTART_TEXT = 'Could not reset the wallet. Cancel and try again.';
const SETUP_TEXT = /Set up your wallet in the Adena tab/;

const mocks = vi.hoisted(() => ({
  sidePanel: true,
  exists: true,
  locked: false,
  account: null as { id: string } | null,
  wallet: null as { accounts: never[]; hasHDWallet: () => boolean } | null,
  queryClient: undefined as unknown,
  walletClear: vi.fn(),
  storedParts: vi.fn(),
  initWallet: vi.fn(),
  lastStep: vi.fn(),
  removeAccount: vi.fn(),
  openRegister: vi.fn(),
  closeUnlessSidePanel: vi.fn(),
}));

vi.mock('./app-provider', () => ({
  default: ({ children }: PropsWithChildren): React.ReactElement => {
    const [queryClient] = useState(() => new QueryClient());
    mocks.queryClient = queryClient;
    return (
      <JotaiProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider theme={theme}>{children}</ThemeProvider>
        </QueryClientProvider>
      </JotaiProvider>
    );
  },
}));

vi.mock('@hooks/use-context', () => {
  const step = async (): Promise<boolean> => true;
  const services = {
    walletService: {
      id: 'wallet',
      clear: (): unknown => mocks.walletClear(),
      // Removes the wallet itself before the rest of the reset, while there is one.
      clearIfOnlyAccount: async (): Promise<boolean> => {
        if (mocks.exists) {
          await mocks.walletClear();
        }
        return true;
      },
      existsWallet: async (): Promise<boolean> => mocks.exists,
      getShownWalletIdentity: (): null => null,
      getStoredWalletParts: (): unknown => mocks.storedParts(),
      isLocked: async (): Promise<boolean> => mocks.locked,
    },
    accountService: { clear: step, deleteAccountNames: step },
    addressBookService: { clear: step },
    chainService: { clear: step },
    establishService: { clear: step },
    establishAtomOneService: { clear: step },
    sessionRepository: { clear: step },
    tokenService: { clear: (): unknown => mocks.lastStep() },
  };
  const initNetworkMetainfos = async (): Promise<boolean> => true;
  return {
    useAdenaContext: (): unknown => services,
    useWalletContext: (): unknown => ({ wallet: mocks.wallet, initWallet: mocks.initWallet, initNetworkMetainfos }),
  };
});

// The gate under test is in RunApp; the router only needs the reset screens and somewhere to leave to.
vi.mock('@router/popup/index', async () => {
  const { Route, Routes, useLocation, useNavigate } = await import('react-router');
  const { ResetWallet } = await import('@pages/popup/certify/reset-wallet');
  const { RemoveAccount } = await import('@pages/popup/certify/remove-account');

  const PopupRouter = (): React.ReactElement => {
    const navigate = useNavigate();
    const { pathname } = useLocation();
    return (
      <>
        <span data-testid='path'>{pathname}</span>
        <button onClick={(): void => { navigate(RoutePath.Setting); }}>Header settings</button>
        <button
          onClick={(): void => { navigate(RoutePath.ResetWallet, { state: { from: 'forgot-password' } }); }}
        >
          Forgot password
        </button>
        <button onClick={(): void => { navigate(RoutePath.RemoveAccount); }}>Remove this account</button>
        <Routes>
          <Route path={RoutePath.ResetWallet} element={<ResetWallet />} />
          <Route path={RoutePath.RemoveAccount} element={<RemoveAccount />} />
          <Route path='*' element={null} />
        </Routes>
      </>
    );
  };
  return { PopupRouter };
});

vi.mock('./use-app', () => ({ default: vi.fn() }));
vi.mock('@hooks/use-load-accounts', () => ({ useLoadAccounts: (): unknown => ({ state: 'NONE' }) }));
vi.mock('@hooks/use-address-book', () => ({ useAddressBook: (): unknown => ({ initAddressBook: vi.fn() }) }));
vi.mock('@hooks/use-link', () => {
  const link = { openRegister: mocks.openRegister };
  return { default: (): unknown => link };
});
vi.mock('@hooks/use-close-popup-beside-side-panel', () => ({ useClosePopupBesideSidePanel: vi.fn() }));
vi.mock('@hooks/use-side-panel-approval-host', () => ({ useSidePanelApprovalHost: vi.fn() }));
vi.mock('@hooks/use-side-panel-sync', () => ({ useSidePanelSync: vi.fn() }));
vi.mock('@hooks/use-extension-window-manager', () => ({
  default: (): unknown => ({ closeAllExtensionWindows: async (): Promise<void> => undefined }),
}));
vi.mock('@hooks/helpers/token-order-cache', () => ({ clearTokenOrderCache: async (): Promise<void> => undefined }));
vi.mock('@hooks/use-current-account', () => ({
  useCurrentAccount: (): unknown => ({ currentAccount: mocks.account }),
}));
vi.mock('@hooks/use-remove-account', () => ({
  useRemoveAccount: (): unknown => ({ removeAccount: mocks.removeAccount }),
}));
vi.mock('@common/utils/side-panel', () => ({
  isSidePanelSurface: (): boolean => mocks.sidePanel,
  closeUnlessSidePanel: mocks.closeUnlessSidePanel,
  getApprovalRoutesKey: (): string => '',
}));
vi.mock('@common/ai/ai-tab', () => ({ isAiTab: (): boolean => false }));
vi.mock('@common/utils/browser-utils', () => ({ isFirefox: (): boolean => false, isToolbarPanel: (): boolean => false }));
vi.mock('@styles/global-style', () => ({ GlobalPopupStyle: (): null => null }));
// These click as soon as a screen opens. The click held back until the schedules are read has tests of its own.
vi.mock('@hooks/ai/use-leftover-schedules', async importOriginal => ({
  ...await importOriginal<object>(),
  useLeftoverSchedules: (): never[] => [],
}));

const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement;
const click = (name: string): void => {
  fireEvent.click(button(name));
};
const path = (): string | null => screen.getByTestId('path').textContent;

const open = async (route: RoutePath): Promise<void> => {
  window.location.hash = `#${route}`;
  render(<App />);
  await screen.findByTestId('path');
};

/** Lets the queries dropped by the reset refetch and their effects run. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 50));
  });
};

const failOnce = (): void => {
  // Both passes of one reset.
  mocks.lastStep.mockRejectedValueOnce(new Error('stuck')).mockRejectedValueOnce(new Error('stuck'));
};

const failToRead = (): void => {
  // As the screen opens and as the reset starts.
  mocks.storedParts.mockRejectedValueOnce(new Error('unreadable')).mockRejectedValueOnce(new Error('unreadable'));
};

const expectSetup = async (sidePanel: boolean): Promise<void> => {
  if (sidePanel) {
    await screen.findByText(SETUP_TEXT);
    return;
  }
  await waitFor(() => expect(mocks.openRegister).toHaveBeenCalledTimes(1));
  expect(mocks.closeUnlessSidePanel).toHaveBeenCalled();
};

describe('the reset screen when the reset fails', () => {
  beforeEach(() => {
    mocks.sidePanel = true;
    mocks.exists = true;
    mocks.locked = false;
    mocks.account = { id: 'account' };
    mocks.wallet = { accounts: [], hasHDWallet: (): boolean => false };
    mocks.walletClear.mockReset().mockImplementation(async () => {
      mocks.exists = false;
      mocks.locked = true;
      mocks.account = null;
      mocks.wallet = null;
    });
    mocks.storedParts.mockReset().mockImplementation(async () => ({ vault: mocks.exists, salt: mocks.exists ? 'salt' : null, id: mocks.exists ? 'id' : null }));
    // Reads the wallet again into the page, which a reset clears.
    mocks.initWallet.mockReset().mockImplementation(async () => {
      if (mocks.exists) {
        mocks.account = { id: 'account' };
        mocks.wallet = { accounts: [], hasHDWallet: (): boolean => false };
      }
      return true;
    });
    mocks.lastStep.mockReset().mockResolvedValue(true);
    mocks.removeAccount.mockReset().mockResolvedValue('last');
    mocks.openRegister.mockClear();
    mocks.closeUnlessSidePanel.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe.each([
    ['side panel', true],
    ['popup', false],
  ])('in the %s', (_surface, sidePanel) => {
    it.each([
      ['ResetWallet', RoutePath.ResetWallet, 'Reset'],
      ['RemoveAccount', RoutePath.RemoveAccount, 'Remove'],
    ])('keeps %s with the error until a retry succeeds', async (_name, route, label) => {
      mocks.sidePanel = sidePanel;
      failOnce();
      await open(route);

      click(label);
      await screen.findByText(ERROR_TEXT);
      await settle();

      expect(path()).toBe(route);
      expect(button(label).disabled).toBe(false);
      expect(screen.queryByText(SETUP_TEXT)).toBeNull();
      expect(mocks.openRegister).not.toHaveBeenCalled();
      expect(mocks.closeUnlessSidePanel).not.toHaveBeenCalled();

      click(label);
      await expectSetup(sidePanel);
      // Two passes a try; removing the last account first removes the wallet on its own.
      expect(mocks.walletClear).toHaveBeenCalledTimes(route === RoutePath.RemoveAccount ? 5 : 4);
    });

    it('goes to setup on Cancel', async () => {
      mocks.sidePanel = sidePanel;
      failOnce();
      await open(RoutePath.ResetWallet);
      click('Reset');
      await screen.findByText(ERROR_TEXT);
      await settle();

      click('Cancel');

      await expectSetup(sidePanel);
      // Not left on the reset screen, which would come back with the next wallet.
      expect(window.location.hash).not.toContain(RoutePath.ResetWallet);
    });
  });

  describe.each([
    ['side panel', true],
    ['popup', false],
  ])('for a wallet it could not tell apart, in the %s', (_surface, sidePanel) => {
    it.each([
      ['ResetWallet', RoutePath.ResetWallet, 'Reset', 'Forgot password'],
      ['RemoveAccount', RoutePath.RemoveAccount, 'Remove', 'Remove this account'],
    ])('keeps %s until Cancel, then resets when started over', async (_name, route, label, enter) => {
      mocks.sidePanel = sidePanel;
      failToRead();
      // Nothing is removed, and the page has already dropped the account.
      const removeWallet = mocks.walletClear.getMockImplementation() as () => Promise<void>;
      mocks.walletClear.mockImplementation(async () => {
        mocks.account = null;
        mocks.wallet = null;
        throw new Error('stuck');
      });
      await open(RoutePath.Setting);
      click(enter);
      click(label);
      await screen.findByText(RESTART_TEXT);
      await settle();

      click(label);
      await settle();

      expect(path()).toBe(route);
      expect(screen.getByText(RESTART_TEXT)).toBeTruthy();
      expect(screen.queryByText(ERROR_TEXT)).toBeNull();
      expect(button(label).disabled).toBe(false);
      // Removing the last account stops where it removes the wallet on its own.
      expect(mocks.walletClear).toHaveBeenCalledTimes(route === RoutePath.RemoveAccount ? 1 : 2);

      click('Cancel');
      await waitFor(() => expect(path()).not.toBe(route));
      await settle();

      mocks.walletClear.mockImplementation(removeWallet);
      click(enter);
      expect(screen.queryByText(RESTART_TEXT)).toBeNull();
      click(label);
      await expectSetup(sidePanel);
      expect(mocks.walletClear).toHaveBeenCalledTimes(4);
    });
  });

  it.each([
    ['side panel', true],
    ['popup', false],
  ])('leaves the screen without setup when another window replaced the wallet, in the %s', async (_surface, sidePanel) => {
    mocks.sidePanel = sidePanel;
    // Read as the screen opens; the replacement has the same salt.
    mocks.storedParts.mockResolvedValueOnce({ vault: true, salt: 'salt', id: 'replaced' });
    await open(RoutePath.ResetWallet);

    click('Reset');
    await waitFor(() => expect(path()).not.toBe(RoutePath.ResetWallet));
    await settle();

    expect(mocks.initWallet).toHaveBeenCalled();
    expect(mocks.walletClear).not.toHaveBeenCalled();
    expect(mocks.openRegister).not.toHaveBeenCalled();
    expect(mocks.closeUnlessSidePanel).not.toHaveBeenCalled();
    expect(screen.queryByText(SETUP_TEXT)).toBeNull();
  });

  it('goes to the lock screen on Cancel when the password is gone from a wallet it could not tell apart', async () => {
    failToRead();
    mocks.walletClear.mockImplementation(async () => {
      mocks.locked = true;
      throw new Error('stuck');
    });
    await open(RoutePath.ResetWallet);
    click('Reset');
    await screen.findByText(RESTART_TEXT);
    await settle();
    expect(path()).toBe(RoutePath.ResetWallet);

    click('Cancel');

    await waitFor(() => expect(path()).toBe(RoutePath.Login));
  });

  it('stays, with both buttons disabled, while the reset runs', async () => {
    let finish: () => void = () => undefined;
    mocks.lastStep.mockReturnValueOnce(new Promise<void>((resolve) => {
      finish = resolve;
    }));
    await open(RoutePath.ResetWallet);

    click('Reset');
    await waitFor(() => expect(mocks.lastStep).toHaveBeenCalled());
    // What a page sync writes once the session password is gone.
    const queryClient = mocks.queryClient as QueryClient;
    act(() => {
      queryClient.setQueryData(makeWalletExistsQueryKey('wallet'), false);
      queryClient.setQueryData(makeWalletLockedQueryKey('wallet'), true);
    });
    await settle();

    expect(path()).toBe(RoutePath.ResetWallet);
    expect(screen.queryByText(SETUP_TEXT)).toBeNull();
    expect(button('Reset').disabled).toBe(true);
    expect(button('Cancel').disabled).toBe(true);
    click('Reset');

    await act(async () => finish());
    await screen.findByText(SETUP_TEXT);
    expect(mocks.walletClear).toHaveBeenCalledTimes(2);
  });

  it('removes the last account once when Remove is clicked twice', async () => {
    let answer: (value: string) => void = () => undefined;
    mocks.removeAccount.mockReturnValue(new Promise<string>((resolve) => {
      answer = resolve;
    }));
    await open(RoutePath.RemoveAccount);

    click('Remove');
    click('Remove');
    await act(async () => answer('last'));

    await screen.findByText(SETUP_TEXT);
    expect(mocks.removeAccount).toHaveBeenCalledTimes(1);
    expect(mocks.walletClear).toHaveBeenCalledTimes(3);
  });

  it('goes to setup when the failed screen is left by the header', async () => {
    failOnce();
    await open(RoutePath.ResetWallet);
    click('Reset');
    await screen.findByText(ERROR_TEXT);
    await settle();

    click('Header settings');

    await screen.findByText(SETUP_TEXT);
  });

  it('keeps the screen opened from the lock screen', async () => {
    mocks.locked = true;
    failOnce();
    await open(RoutePath.Login);
    click('Forgot password');

    click('Reset');
    await screen.findByText(ERROR_TEXT);
    await settle();

    expect(path()).toBe(RoutePath.ResetWallet);
  });

  it('goes to the lock screen on Cancel while the wallet is still there', async () => {
    mocks.walletClear.mockImplementation(async () => {
      mocks.locked = true;
      throw new Error('stuck');
    });
    await open(RoutePath.ResetWallet);

    click('Reset');
    await screen.findByText(ERROR_TEXT);
    await settle();
    expect(path()).toBe(RoutePath.ResetWallet);

    click('Cancel');

    await waitFor(() => expect(path()).toBe(RoutePath.Login));
    expect(screen.queryByText(SETUP_TEXT)).toBeNull();
  });
});
