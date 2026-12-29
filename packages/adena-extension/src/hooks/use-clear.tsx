import { WALLET_RESET_LOCK } from '@common/constants/storage.constant';
import { withPasswordLock } from '@common/utils/password-lock';
import { runAllSteps } from '@common/utils/run-all-steps';
import { runExclusive } from '@common/utils/web-lock';
import { BalanceState, CommonState, NetworkState, WalletState } from '@states';
import { useQueryClient } from '@tanstack/react-query';
import { useSetAtom, useStore } from 'jotai';
import { useResetAtom } from 'jotai/utils';

import { clearTokenOrderCache } from './helpers/token-order-cache';
import { useAdenaContext, useWalletContext } from './use-context';
import useExtensionWindowManager from './use-extension-window-manager';

export type ClearOptions = {
  /** Reset only while this is still the wallet's only account. */
  onlyAccountId?: string;
  /** The wallet has other accounts by now, so nothing was removed. */
  onKept?: () => void;
};

export type UseClearReturn = {
  clear: (options?: ClearOptions) => Promise<boolean>;
};

export const useClear = (): UseClearReturn => {
  const {
    walletService,
    accountService,
    addressBookService,
    chainService,
    establishService,
    establishAtomOneService,
    sessionRepository,
    tokenService,
  } = useAdenaContext();
  const { initWallet, initNetworkMetainfos } = useWalletContext();
  const queryClient = useQueryClient();
  const clearCurrentAccount = useResetAtom(WalletState.currentAccount);
  const setWalletState = useSetAtom(WalletState.state);
  const store = useStore();
  const clearTransactionHistory = useResetAtom(WalletState.transactionHistory);
  const clearHistoryPosition = useResetAtom(CommonState.historyPosition);
  const clearCurrentNetwork = useResetAtom(NetworkState.currentNetwork);
  const clearIsLoading = useResetAtom(BalanceState.isLoading);
  const clearAccountTokenBalances = useResetAtom(BalanceState.accountTokenBalances);
  const clearAddressBook = useResetAtom(WalletState.addressBook);

  const { closeAllExtensionWindows } = useExtensionWindowManager();

  // Setup stores a vault with a salt of its own. A late write from an open page restores
  // the removed vault without one, or with the one it had.
  const hasOtherWallet = async (): Promise<boolean> => {
    const { vault, salt } = await walletService.getStoredWalletParts();
    return vault && salt !== null && salt !== store.get(WalletState.resetTarget)?.salt;
  };

  // With the target unknown a retry leaves a stored wallet alone, so say what does work.
  const noteWalletKept = async (): Promise<void> => {
    const isWalletKept = store.get(WalletState.resetTarget) === null
      && (await hasOtherWallet().catch(() => false));
    store.set(WalletState.resetMustRestart, isWalletKept);
  };

  const removeAll = async (): Promise<boolean> => {
    setWalletState('CREATE');
    clearTransactionHistory();
    clearHistoryPosition();
    clearCurrentAccount();
    clearIsLoading();
    clearAccountTokenBalances();
    clearCurrentNetwork();
    clearAddressBook();
    // Awaited: the other windows run their own JavaScript contexts, and a
    // token order write started in one of them would otherwise be free to
    // land after the caches below are cleared.
    await closeAllExtensionWindows().catch(console.warn);
    const steps = [
      () => walletService.clear(),
      () => accountService.clear(),
      () => accountService.deleteAccountNames(),
      () => addressBookService.clear(),
      () => chainService.clear(),
      () => establishService.clear(),
      () => establishAtomOneService.clear(),
      () => sessionRepository.clear(),
      () => tokenService.clear(),
      // Keyed by account id, so the ids outlive the wallet unless dropped here.
      clearTokenOrderCache,
    ];
    let succeeded = false;
    try {
      // Waits out writes under the password. Twice: other writes may land meanwhile too.
      await withPasswordLock(() => runAllSteps([...steps, ...steps]));
      succeeded = true;
    }
    catch (error) {
      await noteWalletKept();
      throw error;
    }
    finally {
      queryClient.clear();
      store.set(WalletState.resetStatus, succeeded ? 'NONE' : 'FAILED');
    }
    return true;
  };

  // This page shows what is stored again; a failed reload must not keep the reset screen.
  const reload = async (): Promise<void> => {
    await initWallet().catch(console.warn);
    await initNetworkMetainfos().catch(console.warn);
    store.set(WalletState.resetStatus, 'NONE');
  };

  const clear = async (options?: ClearOptions): Promise<boolean> => {
    const isRetry = store.get(WalletState.resetStatus) === 'FAILED';
    store.set(WalletState.resetStatus, 'PENDING');
    store.set(WalletState.resetMustRestart, false);
    // Held across both passes, so a wallet set up on another page is saved after them.
    return runExclusive(WALLET_RESET_LOCK, async () => {
      if (!isRetry) {
        // A wallet that cannot be read can still be reset.
        const parts = await walletService.getStoredWalletParts().catch(() => null);
        store.set(WalletState.resetTarget, parts && { salt: parts.salt });
        store.set(WalletState.resetOnlyAccountId, options?.onlyAccountId ?? null);
      }
      // A retry leaves any other wallet alone. Nothing is removed while that cannot be read.
      else if (await hasOtherWallet()) {
        // With the target unknown it may be that wallet still. The screen stays failed and
        // no retry removes it; only a reset started over does.
        if (store.get(WalletState.resetTarget) === null) {
          store.set(WalletState.resetMustRestart, true);
          store.set(WalletState.resetStatus, 'FAILED');
          return false;
        }
        // The failed reset had cleared this page.
        await reload();
        return true;
      }
      // Checked again where the wallet is removed, so no account added meanwhile goes with it.
      const onlyAccountId = store.get(WalletState.resetOnlyAccountId);
      if (onlyAccountId) {
        const isRemoved = await walletService.clearIfOnlyAccount(onlyAccountId).catch(async (error) => {
          await noteWalletKept();
          throw error;
        });
        if (!isRemoved) {
          await reload();
          options?.onKept?.();
          return false;
        }
      }
      return removeAll();
    }).catch((error) => {
      store.set(WalletState.resetStatus, 'FAILED');
      throw error;
    });
  };

  return { clear };
};
