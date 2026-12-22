import { useEffect } from 'react';
import { AppState, AppStateStatus } from 'react-native';

import { isOpenedByBrowser, isReturnOnceSent, markOpenedByBrowser, markReturnOnceSent, returnToBrowser } from '../deeplink/browser-link';
import { setRelayCallbackHandler } from '../deeplink/open-dapp-callback';
import { useContainer } from '../di/container-provider';
import { RelayPairingError } from '../services/relay.service';
import { useDappRequestStore } from '../stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { useToastStore } from '../stores/toast.store';

const RETURN_HINT = 'Done. Go back to your browser to continue.';
const STILL_SENDING = 'Adena is still sending the result. Keep it open for a moment, then go back to your browser.';
const PAIRING_FAILED = 'Could not connect to the app. Connect again from your browser.';

// Once nothing else waits, the page that opened Adena gets the user back. In the background nothing is sent, so an
// answer the relay has not taken yet keeps Adena in front.
const leaveForBrowser = (hasUnsentAnswers: boolean): void => {
  const { queue, active } = useDappRequestStore.getState();

  if (!isOpenedByBrowser() || queue.length > 0 || active) {
    return;
  }

  if (hasUnsentAnswers) {
    markReturnOnceSent();
    useToastStore.getState().show(STILL_SENDING, 'info');
  }
  else if (!returnToBrowser()) {
    useToastStore.getState().show(RETURN_HINT, 'success');
  }
};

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
    setRelayCallbackHandler(url => relayService.handleCallback(url).then(() => leaveForBrowser(relayService.hasUnsentAnswers()), (error: unknown) => {
      if (!(error instanceof RelayPairingError)) {
        markReturnOnceSent();
      }

      useToastStore.getState().show(
        error instanceof RelayPairingError ? (isOpenedByBrowser() ? PAIRING_FAILED : error.message) : 'Could not reach the app yet. Adena will send the result once the connection is back.',
        'error',
      );
    }));
    const stopAnswers = relayService.onAnswerSent(() => {
      if (isReturnOnceSent() && !relayService.hasUnsentAnswers()) {
        leaveForBrowser(false);
      }
    });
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
        // The user left by themselves; coming back later is not the page's doing.
        markOpenedByBrowser(false);
      }
    };

    apply(AppState.currentState === 'background' ? 'background' : 'active');
    const appState = AppState.addEventListener('change', apply);

    return (): void => {
      appState.remove();
      stopSessions();
      stopAnswers();
      relayService.stop();
      relayService.setRequestHandler(null);
      setRelayCallbackHandler(null);
    };
  }, [hasWallet, notificationService, relayService]);
};
