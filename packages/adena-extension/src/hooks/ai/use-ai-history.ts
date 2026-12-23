import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { useQuery, UseQueryResult } from '@tanstack/react-query';
import { TransactionWithPageInfo } from '@types';

/** The latest transactions of the account, from the wallet's own history source. */
export const useAiHistory = (): UseQueryResult<TransactionWithPageInfo> => {
  const { transactionHistoryService } = useAdenaContext();
  const { currentNetwork } = useNetwork();
  const { currentAddress } = useCurrentAccount();
  return useQuery({
    queryKey: ['ai-suggestion-history', currentNetwork.networkId, currentAddress],
    queryFn: () => transactionHistoryService.fetchAllTransactionHistory(currentAddress ?? '', null),
    enabled: !!currentAddress && transactionHistoryService.supported,
    staleTime: 60_000,
    retry: 1,
  });
};
