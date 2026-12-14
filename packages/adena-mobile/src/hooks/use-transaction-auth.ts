import { useCallback, useRef } from 'react';

import { toErrorMessage } from '../core/error-message';
import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { SecurePrompt } from '../security/secure-store';
import { useToastStore } from '../stores/toast.store';

export const TRANSACTION_AUTH_PROMPT: SecurePrompt = { title: 'Confirm transaction', cancel: 'Cancel' };

// Runs `run` only after the transaction biometric check passes (or when it is off). A cancel or failure
// rejects without calling `run`; failures other than a cancel are also shown as a toast.
export type TransactionAuth = <T>(run: () => Promise<T>) => Promise<T>;

export const useTransactionAuth = (): TransactionAuth => {
  const { walletService } = useContainer();
  const showToast = useToastStore(state => state.show);
  // A second confirm while the prompt is up must not open another prompt or run twice.
  const promptingRef = useRef(false);

  return useCallback(async <T>(run: () => Promise<T>): Promise<T> => {
    if (promptingRef.current) {
      throw new AppError(AppErrorCode.REQUEST_IN_PROGRESS, 'Already confirming');
    }

    promptingRef.current = true;

    try {
      await walletService.confirmTransactionBiometrics(TRANSACTION_AUTH_PROMPT);
    }
    catch (error) {
      if (!isAppError(error, AppErrorCode.BIOMETRICS_CANCELED)) {
        showToast(toErrorMessage(error), 'error', { placement: 'top' });
      }

      throw error;
    }
    finally {
      promptingRef.current = false;
    }

    return run();
  }, [showToast, walletService]);
};
