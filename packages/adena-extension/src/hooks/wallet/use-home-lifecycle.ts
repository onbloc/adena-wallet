import useAppNavigate from '@hooks/use-app-navigate';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { usePreventHistoryBack } from '@hooks/use-prevent-history-back';
import { useTokenMetainfo } from '@hooks/use-token-metainfo';
import { WalletState } from '@states';
import { RoutePath } from '@types';
import { useAtom } from 'jotai';
import { useEffect } from 'react';

// `updateAllTokenMetainfos` walks the account's full transfer history to find
// tokens the wallet has never seen — expensive, and not a balance read. The
// initial pass runs in `initTokenMetainfos` on every account/network change;
// this is only the safety net for a token arriving while the wallet sits open.
const TOKEN_DISCOVERY_INTERVAL = 60_000;

/** What every home screen does, whichever mode it shows. */
export const useHomeLifecycle = (): void => {
  usePreventHistoryBack();
  const { navigate } = useAppNavigate();
  const [state] = useAtom(WalletState.state);
  const { currentNetwork } = useNetwork();
  const { currentAccount } = useCurrentAccount();
  const { updateAllTokenMetainfos } = useTokenMetainfo();

  useEffect(() => {
    if (state === 'CREATE') {
      navigate(RoutePath.Home);
    }
  }, [state]);

  useEffect(() => {
    if (!currentAccount?.id || !currentNetwork.chainId) {
      return;
    }

    const interval = setInterval(() => {
      updateAllTokenMetainfos();
    }, TOKEN_DISCOVERY_INTERVAL);

    return (): void => {
      clearInterval(interval);
    };
  }, [currentAccount?.id, currentNetwork.chainId]);
};
