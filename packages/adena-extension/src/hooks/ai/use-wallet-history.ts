import { useNetworkProfile } from '@hooks/use-network-profile';
import { useTransactionHistory } from '@hooks/wallet/transaction-history/use-transaction-history';
import { useTransactionHistoryPage } from '@hooks/wallet/transaction-history/use-transaction-history-page';

/** The same transactions the wallet's History screen shows for this network. */
export const useWalletHistory = (): ReturnType<typeof useTransactionHistoryPage> => {
  const profile = useNetworkProfile();
  const usesApi = profile?.chainType === 'gno' && !!profile.apiUrl;
  const page = useTransactionHistoryPage({ enabled: usesApi });
  const common = useTransactionHistory({ enabled: !usesApi });
  return usesApi ? page : common;
};
