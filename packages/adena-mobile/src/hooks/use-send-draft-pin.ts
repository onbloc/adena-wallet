import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Network } from '../domain/network';
import { MainStackParamList } from '../navigation/types';
import { useToastStore } from '../stores/toast.store';
import { useLeaveWhenOnTop } from './use-leave-when-on-top';

export const SEND_NETWORK_CHANGED_NOTICE = 'Network changed. Send canceled.';
export const SEND_WALLET_CHANGED_NOTICE = 'Wallet changed. Send canceled.';

export interface UseSendDraftPinReturn {
  // True from the render where the selection left the pinned one; stays true even if it comes back.
  abandoned: boolean;
  // Live check for async callbacks: also true before the switch has re-rendered this screen.
  isAbandoned: () => boolean;
  // Closes the send flow back to the wallet home (now if on top, else once back on top).
  // `canceled` announces that the draft was dropped rather than sent.
  leave: (canceled: boolean) => void;
}

// A send draft (asset, recipient, amount) belongs to the network and account it was started on; a dApp request
// that switches the wallet's network must not carry it over, so the draft is abandoned for good.
export const useSendDraftPin = <R extends keyof MainStackParamList>(
  navigation: NativeStackNavigationProp<MainStackParamList, R>,
  routeKey: string,
  network: Network,
  account: Account | null,
): UseSendDraftPinReturn => {
  const { accountService, networkService } = useContainer();
  const showToast = useToastStore(state => state.show);
  const [pinned] = useState(() => ({ networkId: network.id, accountId: account?.id ?? null }));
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

  const leaveWhenOnTop = useLeaveWhenOnTop(navigation, routeKey);

  const leave = useCallback((canceled: boolean): void => leaveWhenOnTop(canceled
    ? (): void => {
        const networkChanged = (changedRef.current ?? (networkService.getCurrentNetwork().id !== pinned.networkId ? 'network' : 'wallet')) === 'network';

        showToast(networkChanged ? SEND_NETWORK_CHANGED_NOTICE : SEND_WALLET_CHANGED_NOTICE, 'info', { placement: 'top' });
      }
    : undefined), [leaveWhenOnTop, networkService, pinned, showToast]);

  return { abandoned: changed !== null || moved, isAbandoned, leave };
};
