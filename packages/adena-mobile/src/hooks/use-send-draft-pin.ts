import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Network } from '../domain/network';
import { MainStackParamList, MainTabParamList, SendOrigin } from '../navigation/types';
import { useToastStore } from '../stores/toast.store';
import { useWhenOnTop } from './use-when-on-top';

export const SEND_NETWORK_CHANGED_NOTICE = 'Network changed. Send canceled.';
export const SEND_WALLET_CHANGED_NOTICE = 'Wallet changed. Send canceled.';

type WalletTab = NonNullable<MainTabParamList['Wallet']>['tab'];

export interface UseSendDraftPinReturn {
  // True from the render where the selection left the pinned one; stays true even if it comes back.
  abandoned: boolean;
  // Live check for async callbacks: also true before the switch has re-rendered this screen.
  isAbandoned: () => boolean;
  // Records that a tx of this draft went out or may have, so a later leave never announces a cancel.
  markSent: () => void;
  // Closes the send flow back to the wallet home, now if on top, else once back on top (a dApp request above is
  // never popped). 'canceled' (nothing was signed) announces the cancel; 'sent' (a tx went out or may have) never
  // turns into a cancel later, and shows `error` when it failed.
  leave: (exit: 'canceled' | 'sent', options?: { tab?: WalletTab; error?: string }) => void;
}

// A send draft (asset, recipient, amount) belongs to the network and account it was started on; a dApp request
// that switches the wallet's network must not carry it over, so the draft is abandoned for good. `origin` pins a
// draft whose asset was picked on an earlier screen; a mount under another selection starts abandoned.
export const useSendDraftPin = <R extends keyof MainStackParamList>(
  navigation: NativeStackNavigationProp<MainStackParamList, R>,
  routeKey: string,
  network: Network,
  account: Account | null,
  origin?: SendOrigin,
): UseSendDraftPinReturn => {
  const { accountService, networkService } = useContainer();
  const showToast = useToastStore(state => state.show);
  const [pinned] = useState<SendOrigin>(() => origin ?? { networkId: network.id, accountId: account?.id ?? null });
  // The first change seen, which the cancel notice names; latched so switching back does not revive the draft.
  const [changed, setChanged] = useState<'network' | 'wallet' | null>(null);
  const changedRef = useRef(changed);
  const networkMoved = network.id !== pinned.networkId;
  const moved = networkMoved || (account?.id ?? null) !== pinned.accountId;

  if (moved && changed === null) {
    setChanged(networkMoved ? 'network' : 'wallet');
  }

  useEffect(() => {
    changedRef.current = changed;
  }, [changed]);

  const isAbandoned = useCallback((): boolean => changedRef.current !== null
    || networkService.getCurrentNetwork().id !== pinned.networkId
    || (accountService.getCurrentAccount()?.id ?? null) !== pinned.accountId, [accountService, networkService, pinned]);

  const whenOnTop = useWhenOnTop(navigation, routeKey);
  const sentRef = useRef(false);
  const leftAsSentRef = useRef(false);

  const markSent = useCallback((): void => {
    sentRef.current = true;
  }, []);

  const leave = useCallback((exit: 'canceled' | 'sent', { tab, error }: { tab?: WalletTab; error?: string } = {}): void => {
    if (exit === 'canceled' && leftAsSentRef.current) {
      return;
    }

    sentRef.current ||= exit === 'sent';
    leftAsSentRef.current = sentRef.current;

    const announce = (): void => {
      if (error) {
        showToast(error, 'error', { placement: 'top' });
      }
      else if (!sentRef.current) {
        const networkChanged = (changedRef.current ?? (networkService.getCurrentNetwork().id !== pinned.networkId ? 'network' : 'wallet')) === 'network';

        showToast(networkChanged ? SEND_NETWORK_CHANGED_NOTICE : SEND_WALLET_CHANGED_NOTICE, 'info', { placement: 'top' });
      }
    };

    whenOnTop(() => {
      announce();
      navigation.popTo('Main', tab ? { screen: 'Wallet', params: { tab } } : { screen: 'Wallet' });
    });
  }, [navigation, networkService, pinned, showToast, whenOnTop]);

  return { abandoned: changed !== null || moved, isAbandoned, markSent, leave };
};
