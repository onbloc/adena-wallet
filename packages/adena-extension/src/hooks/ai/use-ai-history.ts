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
    queryKey: ['ai-recipient-history', currentNetwork.networkId, currentAddress],
    queryFn: () => transactionHistoryService.fetchAllTransactionHistory(currentAddress ?? '', null),
    enabled: !!currentAddress && transactionHistoryService.supported,
    staleTime: 60_000,
    // A minute-old answer may miss the last send.
    refetchOnMount: 'always',
    retry: 1,
  });
};
