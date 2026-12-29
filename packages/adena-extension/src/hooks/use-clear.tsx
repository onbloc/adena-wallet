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

export type UseClearReturn = {
  clear: () => Promise<boolean>;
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
      // A wallet that cannot be read may still be there.
      const isRemoved = await walletService.getStoredWalletParts().then(
        ({ vault, salt }) => !vault && !salt,
        () => false,
      );
      store.set(WalletState.resetRemovedWallet, isRemoved);
      throw error;
    }
    finally {
      queryClient.clear();
      store.set(WalletState.resetStatus, succeeded ? 'NONE' : 'FAILED');
    }
    return true;
  };

  // A late account update from an open page restores the vault only, never its salt.
  const hasNewWallet = (): Promise<boolean> =>
    walletService.getStoredWalletParts().then(({ vault, salt }) => vault && salt);

  const clear = async (): Promise<boolean> => {
    const retryWithoutWallet = store.get(WalletState.resetStatus) === 'FAILED'
      && store.get(WalletState.resetRemovedWallet);
    store.set(WalletState.resetStatus, 'PENDING');
    // Held across both passes, so a wallet set up on another page is saved after them.
    return runExclusive(WALLET_RESET_LOCK, async () => {
      // A wallet set up since the failed reset removed the last one is not the one to reset.
      // Nothing is removed while that cannot be read.
      if (retryWithoutWallet && (await hasNewWallet())) {
        // The failed reset had cleared this page; a failed reload must not keep its screen.
        await initWallet().catch(console.warn);
        await initNetworkMetainfos().catch(console.warn);
        store.set(WalletState.resetStatus, 'NONE');
        return true;
      }
      return removeAll();
    }).catch((error) => {
      store.set(WalletState.resetStatus, 'FAILED');
      throw error;
    });
  };

  return { clear };
};
