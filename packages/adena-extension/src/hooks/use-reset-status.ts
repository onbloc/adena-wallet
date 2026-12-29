import { WalletState } from '@states';
import { RoutePath } from '@types';
import { useAtom, useAtomValue } from 'jotai';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

import useAppNavigate from './use-app-navigate';
import { useWalletContext } from './use-context';
import { useWallet } from './use-wallet';

const RESET_SCREENS: string[] = [RoutePath.ResetWallet, RoutePath.RemoveAccount];

/**
 * Whether the app must not replace the current screen: a reset is running, or
 * the screen that offers to retry a failed one is open. Leaving it gives up.
 */
export const useResetHold = (): boolean => {
  const { pathname } = useLocation();
  const [status, setStatus] = useAtom(WalletState.resetStatus);
  const { initWallet, initNetworkMetainfos } = useWalletContext();
  const { existWallet } = useWallet();
  const left = status === 'FAILED' && !RESET_SCREENS.includes(pathname);

  useEffect(() => {
    if (!left) {
      return;
    }
    setStatus('NONE');
    // The failed reset had cleared this page; read a wallet that is still there again,
    // or its account cannot be removed until the page is reopened.
    if (existWallet) {
      initWallet().catch(console.warn);
      initNetworkMetainfos().catch(console.warn);
    }
  }, [left]);

  return status !== 'NONE' && !left;
};

export type UseResetScreenReturn = {
  isResetting: boolean;
  isResetFailed: boolean;
  errorText: string;
  cancel: () => void;
};

/** State of the reset on a screen that runs one, and how that screen is left. */
export const useResetScreen = (): UseResetScreenReturn => {
  const [status, setStatus] = useAtom(WalletState.resetStatus);
  const mustRestart = useAtomValue(WalletState.resetMustRestart);
  const { existWallet } = useWallet();
  const { navigate, goBack } = useAppNavigate();

  const cancel = (): void => {
    // With the wallet already removed there is nothing to go back to.
    if (status === 'FAILED' && existWallet === false) {
      setStatus('NONE');
      navigate(RoutePath.Home);
      return;
    }
    // Leaving the screen gives up a failed reset.
    goBack();
  };

  const errorText = mustRestart
    ? 'Could not reset the wallet. Cancel and try again.'
    : 'Could not reset the wallet. Please try again.';

  return { isResetting: status === 'PENDING', isResetFailed: status === 'FAILED', errorText, cancel };
};
