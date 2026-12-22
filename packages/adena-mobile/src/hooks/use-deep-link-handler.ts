import { useEffect } from 'react';
import { Linking, Platform } from 'react-native';

import { toErrorMessage } from '../core/error-message';
import { isDappRequestUrl } from '../deeplink/dapp-protocol';
import { openDappCallback } from '../deeplink/open-dapp-callback';
import { useContainer } from '../di/container-provider';
import { navigationRef } from '../navigation/navigation-ref';
import { useDappRequestStore } from '../stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { useToastStore } from '../stores/toast.store';

// Queues incoming dApp links and presents them one at a time once the wallet is unlocked.
export const useDeepLinkHandler = (navigationReady: boolean): void => {
  const { dappService } = useContainer();
  const status = useSessionStore(state => state.status);
  const queue = useDappRequestStore(state => state.queue);
  const active = useDappRequestStore(state => state.active);
  const inFlight = useDappRequestStore(state => state.inFlight);
  const showToast = useToastStore(state => state.show);

  useEffect(() => {
    const capture = (url?: string | null): void => {
      if (url && isDappRequestUrl(url) && useDappRequestStore.getState().enqueue(url) === 'full') {
        showToast('Too many pending requests. Try again later.', 'error');
      }
    };

    // Android dApp links belong to InjectSheetActivity, which knows the caller; the main activity takes none.
    if (Platform.OS === 'android') {
      return;
    }

    Linking.getInitialURL().then(capture);
    const subscription = Linking.addEventListener('url', ({ url }) => capture(url));

    return (): void => subscription.remove();
  }, [showToast]);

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
