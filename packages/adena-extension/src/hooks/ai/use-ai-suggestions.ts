import { AiSuggestion, makeSuggestions } from '@common/ai/suggestions';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { MainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { GnotQuote } from './use-gnot-quote';

export const useAiSuggestions = (portfolio: MainPortfolio, gnot: GnotQuote): AiSuggestion[] => {
  const { transactionHistoryService } = useAdenaContext();
  const { currentNetwork } = useNetwork();
  const { currentAddress } = useCurrentAccount();
  const { data: history } = useQuery({
    queryKey: ['ai-suggestion-history', currentNetwork.networkId, currentAddress],
    queryFn: () => transactionHistoryService.fetchAllTransactionHistory(currentAddress ?? '', null),
    enabled: !!currentAddress && transactionHistoryService.supported,
    staleTime: 60_000,
  });

  const { currentBalances, errorNetworkIds, loadingTokenKeys } = portfolio.balance;
  const change24h = gnot.price?.change24h ?? null;
  return useMemo(() => {
    if (!currentAddress) return [];
    const emptyTokens = currentBalances
      .filter(({ display, amount, networkId, tokenId }) =>
        display && amount.value !== '' && Number(amount.value) === 0
        && !errorNetworkIds.has(networkId) && !loadingTokenKeys.has(`${tokenId}:${networkId}`))
      .map(({ symbol, networkId }) => ({
        symbol,
        chain: networkId.startsWith('atomone') ? 'atomone' as const : 'gno' as const,
      }));
    return makeSuggestions({
      owner: currentAddress,
      transactions: history?.transactions ?? [],
      hasMore: history?.page.hasNext ?? false,
      gnotBalance: gnot.balance,
      gnotChange24h: change24h,
      emptyTokens,
      now: Date.now(),
    });
  }, [currentAddress, currentBalances, errorNetworkIds, loadingTokenKeys, history, gnot.balance, change24h]);
};
