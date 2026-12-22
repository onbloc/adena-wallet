import { useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';

import { toErrorMessage } from '../core/error-message';
import { AppErrorCode, isAppError } from '../core/errors';
import { isBrowserLink, markOpenedByBrowser } from '../deeplink/browser-link';
import { isDappRequestUrl } from '../deeplink/dapp-protocol';
import { openDappCallback } from '../deeplink/open-dapp-callback';
import { useContainer } from '../di/container-provider';
import { navigationRef } from '../navigation/navigation-ref';
import { isRelayPairingUrl } from '../relay/relay-protocol';
import { useDappRequestStore } from '../stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { useToastStore } from '../stores/toast.store';

// Queues incoming dApp links and presents them one at a time once the wallet is unlocked.
export const useDeepLinkHandler = (navigationReady: boolean): void => {
  const { dappService, relayService } = useContainer();
  const status = useSessionStore(state => state.status);
  const queue = useDappRequestStore(state => state.queue);
  const active = useDappRequestStore(state => state.active);
  const inFlight = useDappRequestStore(state => state.inFlight);
  const showToast = useToastStore(state => state.show);
  // A pairing link waits here until there is a wallet to connect.
  const [pairingUrl, setPairingUrl] = useState<string | null>(null);
  // The page keeps its link up while Adena decides: the same one again must not restart a pairing.
  const pairedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const capture = (url?: string | null): void => {
      if (url && isBrowserLink(url)) {
        markOpenedByBrowser(true);

        if (isRelayPairingUrl(url) && pairedUrlRef.current !== url) {
          setPairingUrl(url);
        }

        return;
      }

      // On Android the native side passes no other link: InjectSheetActivity, which knows the caller, takes those.
      if (Platform.OS !== 'android' && url && isDappRequestUrl(url) && useDappRequestStore.getState().enqueue(url) === 'full') {
        showToast('Too many pending requests. Try again later.', 'error');
      }
    };

    Linking.getInitialURL().then(capture);
    const subscription = Linking.addEventListener('url', ({ url }) => capture(url));

    return (): void => subscription.remove();
  }, [showToast]);

  useEffect(() => {
    if (!pairingUrl || pairedUrlRef.current === pairingUrl || status === SessionStatus.BOOTING) {
      return;
    }

    setPairingUrl(null);

    if (status !== SessionStatus.LOCKED && status !== SessionStatus.UNLOCKED) {
      showToast('Set up your wallet first, then connect again from your browser.', 'error');
      return;
    }

    if (!relayService.isAvailable()) {
      showToast('Connecting to web apps is not available yet.', 'error');
      return;
    }

    pairedUrlRef.current = pairingUrl;
    showToast('Connecting to the app…', 'info');

    const pair = async (): Promise<void> => {
      const request = await relayService.pair(pairingUrl);

      if (useDappRequestStore.getState().enqueue(request) === 'full') {
        showToast('Too many pending requests. Try again later.', 'error');
        await relayService.refusePairing(request).catch(() => undefined);
      }
    };

    pair().catch((error: unknown) => {
      // May be tried again, e.g. after a lost connection.
      if (pairedUrlRef.current === pairingUrl) {
        pairedUrlRef.current = null;
      }

      showToast(isAppError(error, AppErrorCode.REQUEST_EXPIRED)
        ? 'The connection link expired or the app did not respond. Connect again from your browser.'
        : 'This connection link is invalid. Connect again from your browser.', 'error');
    });
  }, [pairingUrl, relayService, showToast, status]);

  // An unanswered request goes back to the queue when the wallet locks and is shown again after unlock.
  // An in-flight request is left alone: it is answered by its own screen even after locking.
  useEffect(() => {
    if (status !== SessionStatus.UNLOCKED && !inFlight) {
      useDappRequestStore.getState().requeueActive();
    }
  }, [inFlight, status]);

  useEffect(() => {
    if (active || queue.length === 0 || status !== SessionStatus.UNLOCKED || !navigationReady || !navigationRef.isReady()) {
      return;
    }

    const { dequeue, setActive } = useDappRequestStore.getState();
    const item = dequeue();

    if (!item) {
      return;
    }

    const url = typeof item === 'string' ? item : undefined;

    try {
      const request = typeof item === 'string' ? dappService.parseRequestUrl(item) : item;

      // Reopening an answered link gets an error response instead of a second prompt.
      if (dappService.isProcessed(request)) {
        showToast('This request was already handled.', 'error');
        // A tx left unconfirmed by an interrupted approval is looked up first, never re-sent.
        dappService.reconcile(request)
          .catch(() => undefined)
          .then(() => {
            const answer = dappService.answerDuplicate(request);

            return answer ? openDappCallback(answer) : undefined;
          })
          .catch(() => undefined);
        return;
      }

      setActive(url ? { url, request } : { request });
      navigationRef.navigate('DappRequest');
    }
    catch (error) {
      // Without a valid callback there is nobody to answer, so the user is informed locally.
      showToast(toErrorMessage(error, 'Invalid request link'), 'error');
    }
  }, [active, dappService, navigationReady, queue, showToast, status]);
};
