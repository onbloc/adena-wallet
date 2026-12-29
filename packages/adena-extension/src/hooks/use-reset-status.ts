import { WalletState } from '@states';
import { RoutePath } from '@types';
import { useAtom } from 'jotai';
import { useEffect } from 'react';
import { useLocation } from 'react-router';

import useAppNavigate from './use-app-navigate';
import { useWallet } from './use-wallet';

const RESET_SCREENS: string[] = [RoutePath.ResetWallet, RoutePath.RemoveAccount];

/**
 * Whether the app must not replace the current screen: a reset is running, or
 * the screen that offers to retry a failed one is open. Leaving it gives up.
 */
export const useResetHold = (): boolean => {
  const { pathname } = useLocation();
  const [status, setStatus] = useAtom(WalletState.resetStatus);
  const left = status === 'FAILED' && !RESET_SCREENS.includes(pathname);

  useEffect(() => {
    if (left) {
      setStatus('NONE');
    }
  }, [left]);

  return status !== 'NONE' && !left;
};

export type UseResetScreenReturn = {
  isResetting: boolean;
  isResetFailed: boolean;
  cancel: () => void;
};

/** State of the reset on a screen that runs one, and how that screen is left. */
export const useResetScreen = (): UseResetScreenReturn => {
  const [status, setStatus] = useAtom(WalletState.resetStatus);
  const { existWallet } = useWallet();
  const { navigate, goBack } = useAppNavigate();

  const cancel = (): void => {
    if (status !== 'FAILED') {
      goBack();
      return;
    }
    setStatus('NONE');
    // With the wallet already removed there is nothing to go back to.
    if (existWallet === false) {
      navigate(RoutePath.Home);
      return;
    }
    goBack();
  };

  return { isResetting: status === 'PENDING', isResetFailed: status === 'FAILED', cancel };
};
