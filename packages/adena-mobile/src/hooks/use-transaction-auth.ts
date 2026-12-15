import { useCallback, useEffect, useRef } from 'react';

import { toErrorMessage } from '../core/error-message';
import { AppError, AppErrorCode, isAppError } from '../core/errors';
import { useContainer } from '../di/container-provider';
import { SecurePrompt } from '../security/secure-store';
import { useToastStore } from '../stores/toast.store';

export const TRANSACTION_AUTH_PROMPT: SecurePrompt = { title: 'Confirm transaction', cancel: 'Cancel' };

// Runs `run` only after the transaction biometric check passes (or when it is off). A cancel or failure
// rejects without calling `run`; failures other than a cancel are also shown as a toast.
export type TransactionAuth = <T>(run: () => Promise<T>) => Promise<T>;

// `confirmation` identifies the confirmation on screen (null when none). A check that outlives it, because the
// confirmation was closed or replaced or the screen unmounted while the prompt was up, rejects without running.
export const useTransactionAuth = (confirmation: unknown): TransactionAuth => {
  const { walletService } = useContainer();
  const showToast = useToastStore(state => state.show);
  // A second confirm while the prompt is up must not open another prompt or run twice.
  const promptingRef = useRef(false);
  const confirmationRef = useRef(confirmation);
  const mountedRef = useRef(true);

  confirmationRef.current = confirmation;

  useEffect(() => {
    mountedRef.current = true;

    return (): void => {
      mountedRef.current = false;
    };
  }, []);

  return useCallback(async <T>(run: () => Promise<T>): Promise<T> => {
    if (promptingRef.current) {
      throw new AppError(AppErrorCode.REQUEST_IN_PROGRESS, 'Already confirming');
    }

    const started = confirmationRef.current;

    if (started === null || started === undefined) {
      throw new AppError(AppErrorCode.USER_REJECTED, 'Nothing to confirm');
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

    if (!mountedRef.current || confirmationRef.current !== started) {
      throw new AppError(AppErrorCode.USER_REJECTED, 'The confirmation was closed');
    }

    return run();
  }, [showToast, walletService]);
};
