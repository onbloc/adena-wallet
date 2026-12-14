import { useEffect } from 'react';
import { AppState, AppStateStatus } from 'react-native';

import { setRelayCallbackHandler } from '../deeplink/open-dapp-callback';
import { useContainer } from '../di/container-provider';
import { RelayPairingError } from '../services/relay.service';
import { useDappRequestStore } from '../stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { useToastStore } from '../stores/toast.store';

// Keeps the relay connected while the app is in front, queues its requests and sends their answers.
export const useRelay = (): void => {
  const { relayService, notificationService } = useContainer();
  const status = useSessionStore(state => state.status);
  const hasWallet = status === SessionStatus.LOCKED || status === SessionStatus.UNLOCKED;

  useEffect(() => {
    if (!hasWallet || !relayService.isAvailable()) {
      return undefined;
    }

    relayService.setRequestHandler(request => useDappRequestStore.getState().enqueue(request));
    // Session answers are kept and sent later; a failed pairing is not, so it asks for a new QR code.
    setRelayCallbackHandler(url => relayService.handleCallback(url).then(() => undefined, (error: unknown) => {
      useToastStore.getState().show(
        error instanceof RelayPairingError ? error.message : 'Could not reach the app yet. Adena will send the result once the connection is back.',
        'error',
      );
    }));
    const stopSessions = relayService.onSessionsChanged(() => {
      notificationService.sync().catch(() => undefined);
    });
    // 'inactive' (e.g. the Face ID prompt) keeps the connection; only the background drops it.
    const apply = (state: AppStateStatus): void => {
      if (state === 'active') {
        relayService.start();
      }
      else if (state === 'background') {
        relayService.stop();
      }
    };

    apply(AppState.currentState === 'background' ? 'background' : 'active');
    const appState = AppState.addEventListener('change', apply);

    return (): void => {
      appState.remove();
      stopSessions();
      relayService.stop();
      relayService.setRequestHandler(null);
      setRelayCallbackHandler(null);
    };
  }, [hasWallet, notificationService, relayService]);
};
