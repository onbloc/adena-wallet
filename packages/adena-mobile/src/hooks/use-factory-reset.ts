import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { toErrorMessage } from '../core/error-message';
import { useContainer } from '../di/container-provider';
import { useDappRequestStore } from '../stores/dapp-request.store';
import { useOnboardingStore } from '../stores/onboarding.store';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { useToastStore } from '../stores/toast.store';

// Wipes persisted data, caches and client stores, then returns the app to onboarding.
export const useFactoryReset = (): (() => Promise<void>) => {
  const { appResetService, favoriteService, walletService, notificationService, relayService } = useContainer();
  const queryClient = useQueryClient();

  return useCallback(async () => {
    const statusBefore = useSessionStore.getState().status;

    // Session keys are wiped with the rest, so connected web apps are told first (best effort, a few seconds at most).
    await relayService.reset().catch(() => undefined);

    try {
      // Waits for any push sync in flight; the push server is released afterwards without blocking the reset.
      await notificationService.reset(() => appResetService.resetAll());
    }
    catch (error) {
      // The session is already closed and data may be half removed: follow what is actually stored.
      favoriteService.reset();
      queryClient.clear();
      const status = await walletService.getStatus().catch(() => SessionStatus.LOCKED);

      useSessionStore.getState().setStatus(status);

      // A status change swaps the navigator and unmounts the reset screen, so report it globally.
      if (status !== statusBefore) {
        useToastStore.getState().show(`Reset failed: ${toErrorMessage(error)}`, 'error');
      }

      throw error;
    }

    favoriteService.reset();
    queryClient.clear();
    useDappRequestStore.setState({ queue: [], active: null, inFlight: false });
    useOnboardingStore.getState().clear();
    useToastStore.getState().dismiss();
    useSessionStore.setState(state => ({ status: SessionStatus.EMPTY, revision: state.revision + 1 }));
  }, [appResetService, favoriteService, notificationService, queryClient, relayService, walletService]);
};
