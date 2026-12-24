import useAppNavigate from '@hooks/use-app-navigate';
import useHistoryData from '@hooks/use-history-data';
import { useNetwork } from '@hooks/use-network';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { RoutePath } from '@types';

/**
 * Opens the wallet's transfer screen for a denom or a token realm, without a
 * recipient or an amount. The user picks the token when it is not a single known one.
 */
export const useOpenTransfer = (): ((asset: string) => void) => {
  const { navigate } = useAppNavigate();
  const { clearHistoryData } = useHistoryData();
  const { currentNetwork } = useNetwork();
  const { currentBalances } = useMainPortfolio().balance;
  return (asset) => {
    const found = currentBalances.filter(({ tokenId, networkId }) =>
      networkId === currentNetwork.networkId && (tokenId === asset || tokenId.startsWith(`${asset}.`)));
    if (found.length !== 1) {
      navigate(RoutePath.WalletSearch, { state: { type: 'send' } });
      return;
    }
    // What was typed there before belongs to another transfer.
    clearHistoryData(RoutePath.TransferInput);
    navigate(RoutePath.TransferInput, { state: { tokenBalance: found[0] } });
  };
};
