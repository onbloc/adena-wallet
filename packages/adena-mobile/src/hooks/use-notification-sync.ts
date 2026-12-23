import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useContainer } from '../di/container-provider';
import { navigationRef } from '../navigation/navigation-ref';
import { PushMessage } from '../services/notification.service';
import { useDappRequestStore } from '../stores/dapp-request.store';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { useToastStore } from '../stores/toast.store';

const isRelayPush = (message: PushMessage): boolean => message.data.type === 'relay_request';

// Re-registers the device with the push server whenever the watched accounts or network may have
// changed (unlock, revision bump, foreground, token refresh), shows foreground pushes as toasts, and
// opens the account's activity when a push is tapped.
export const useNotificationSync = (navigationReady: boolean): void => {
  const { notificationService, accountService, networkService } = useContainer();
  const status = useSessionStore(state => state.status);
  const revision = useSessionStore(state => state.revision);
  const hasWallet = status === SessionStatus.LOCKED || status === SessionStatus.UNLOCKED;
  const unlocked = status === SessionStatus.UNLOCKED;
  const [opened, setOpened] = useState<PushMessage | null>(null);
  const handledRef = useRef<PushMessage | null>(null);

  useEffect(() => {
    if (!hasWallet) {
      return undefined;
    }

    const sync = (): void => {
      notificationService.sync().catch(() => undefined);
    };

    sync();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        sync();
      }
    });
    const stopTokenRefresh = notificationService.onTokenRefresh();

    return (): void => {
      appState.remove();
      stopTokenRefresh();
    };
  }, [hasWallet, notificationService, revision]);

  // Balances and addresses stay hidden behind the lock screen: a push toast is dismissed on lock.
  useEffect(() => {
    if (!unlocked) {
      return undefined;
    }

    const shown = new Set<number>();
    const stop = notificationService.onForegroundMessage((message) => {
      // The relay delivers the request itself while the app is open.
      if (isRelayPush(message)) {
        return;
      }

      const text = [message.title, message.body].filter(Boolean).join('\n');

      if (text) {
        useToastStore.getState().show(text, 'info');
        const id = useToastStore.getState().toast?.id;

        if (id !== undefined) {
          shown.add(id);
        }
      }
    });

    return (): void => {
      stop();
      const { toast, dismiss } = useToastStore.getState();

      if (toast && shown.has(toast.id)) {
        dismiss();
      }
    };
  }, [notificationService, unlocked]);

  // A relay request is shown by the relay once the app reconnects, so its tap never replaces a tap still waiting.
  useEffect(() => {
    const openTap = (message: PushMessage | null): void => {
      if (message && !isRelayPush(message)) {
        setOpened(message);
      }
    };

    notificationService.getInitialNotification().then(openTap, () => undefined);
    return notificationService.onNotificationOpened(openTap);
  }, [notificationService]);

  const dappRequestActive = useDappRequestStore(state => state.active !== null);

  // A tapped push waits for unlock, then switches to its account when it is on the current network.
  useEffect(() => {
    if (!opened || opened === handledRef.current || !unlocked || !navigationReady || !navigationRef.isReady()) {
      return;
    }

    // The same tap can come from the launch read and the opened listener.
    const sameTap = opened.messageId !== undefined && opened.messageId === handledRef.current?.messageId;

    if (sameTap) {
      handledRef.current = opened;
      return;
    }

    // A dApp request on screen is answered first; the whole tap, account switch included, waits until it closes.
    if (useDappRequestStore.getState().active) {
      return;
    }

    handledRef.current = opened;

    const network = networkService.getCurrentNetwork();
    const { address, chainId } = opened.data;
    const account = address && chainId === network.chainId ? accountService.findByAddress(address, network) : undefined;

    if (account && accountService.getCurrentAccount()?.id !== account.id) {
      accountService.selectAccount(account.id);
      useSessionStore.getState().bumpRevision();
    }

    // Back to the existing Home: a plain navigate stacks a second one.
    navigationRef.navigate('Main', { screen: 'Wallet', params: { tab: 'activity' } }, { pop: true });
  }, [accountService, dappRequestActive, navigationReady, networkService, opened, unlocked]);
};
