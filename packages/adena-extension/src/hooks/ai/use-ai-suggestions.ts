import { AiSuggestion, makeSuggestions } from '@common/ai/suggestions';
import { AiAccount } from '@common/provider/ai/ai-context';
import { MainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useAi } from './use-ai';
import { useGnotQuote } from './use-gnot-quote';

// The rest of the AI screens is English too.
const LOCALE = 'en';

export const SUGGESTIONS_STALE_MS = 60_000;

interface UseAiSuggestionsOptions {
  portfolio: MainPortfolio;
  canChat: boolean;
  max: number;
}

export const useAiSuggestions = (
  account: AiAccount | null,
  { portfolio, canChat, max }: UseAiSuggestionsOptions,
): AiSuggestion[] => {
  const { login } = useAi();
  const signedIn = account !== null && login === 'ready';
  const { data, isError } = useQuery({
    queryKey: ['ai', account?.key, 'suggestions'],
    queryFn: ({ signal }) => {
      if (!account) throw new Error('No AI account');
      return account.ai.getPromptSuggestions(account.identity, LOCALE, signal);
    },
    enabled: signedIn,
    staleTime: SUGGESTIONS_STALE_MS,
    retry: false,
  });
  const items = signedIn && !isError ? data : undefined;

  const { currentBalances, errorNetworkIds, loadingTokenKeys } = portfolio.balance;
  const { token: gnot, balance: gnotBalance } = useGnotQuote(portfolio);
  return useMemo(() => {
    // Showing an address needs the account, not the service.
    if (!account) return [];
    const emptyTokens = currentBalances
      .filter(token => token !== gnot && token.display && token.amount.value !== '' && Number(token.amount.value) === 0
        && !errorNetworkIds.has(token.networkId) && !loadingTokenKeys.has(`${token.tokenId}:${token.networkId}`))
      .map(({ symbol, networkId }) => ({
        symbol,
        chain: networkId.startsWith('atomone') ? 'atomone' as const : 'gno' as const,
      }));
    return makeSuggestions({ items, needsGnot: gnotBalance === '0', emptyTokens, canChat, max });
  }, [account, items, currentBalances, errorNetworkIds, loadingTokenKeys, gnot, gnotBalance, canChat, max]);
};
