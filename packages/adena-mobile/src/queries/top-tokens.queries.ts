import { useQuery, UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useContainer } from '../di/container-provider';
import { Network } from '../domain/network';
import { SwapToken } from '../domain/swap';
import { TopTokenView, toTopTokens } from '../presenters/top-tokens.presenter';
import { queryKeys } from './query-keys';
import { useTokenPricesQuery } from './token.queries';

// Matches the swap screen's token list cache.
const SWAP_TOKENS_STALE_MS = 5 * 60_000;

export interface TopTokensResult {
  supported: boolean;
  items: TopTokenView[];
  loading: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
}

// The network's DEX token list; idle on networks without a DEX.
export const useSwapTokensQuery = (network: Network, enabled = true): UseQueryResult<SwapToken[], Error> => {
  const { swapService } = useContainer();

  return useQuery({
    queryKey: queryKeys.swapTokens(network.id),
    queryFn: () => swapService.getTokens(network),
    enabled: enabled && swapService.isSupported(network),
    staleTime: SWAP_TOKENS_STALE_MS,
  });
};

// The network's most traded tokens from its DEX, priced by the wallet's feed.
export const useTopTokens = (network: Network, limit: number, enabled = true): TopTokensResult => {
  const { swapService } = useContainer();
  const supported = swapService.isSupported(network);
  const tokensQuery = useSwapTokensQuery(network, enabled);
  // Disabled callers price nothing, even when the swap screen already cached the token list.
  const ranked = useMemo(
    () => (enabled ? toTopTokens(tokensQuery.data ?? [], undefined, limit).map(view => view.token) : []),
    [enabled, limit, tokensQuery.data],
  );
  const prices = useTokenPricesQuery(network, ranked);
  // Price and change wait for the feed briefly; a failed feed leaves the DEX prices without changes.
  const pricesSettled = prices.data !== undefined || prices.isError || prices.fetchStatus === 'idle';
  const items = useMemo(() => toTopTokens(ranked, prices.data, limit), [limit, prices.data, ranked]);

  return {
    supported,
    items: pricesSettled ? items : [],
    loading: supported && enabled && (tokensQuery.isPending || !pricesSettled),
    error: tokensQuery.error,
    refetch: () => (supported && enabled ? Promise.all([tokensQuery.refetch(), ...(ranked.length > 0 ? [prices.refetch()] : [])]) : Promise.resolve()),
  };
};
