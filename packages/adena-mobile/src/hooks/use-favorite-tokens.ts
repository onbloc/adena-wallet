import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useContainer } from '../di/container-provider';
import { Network } from '../domain/network';
import { Token } from '../domain/token';
import { queryKeys } from '../queries/query-keys';
import { useSwapTokensQuery } from '../queries/top-tokens.queries';
import { toDexToken } from './use-unlisted-token';

// The starred tokens as Token objects, in the order they were starred. A token the wallet and registry pages do not
// hold is resolved like Token Details does: exact registry lookup, then the network's DEX list, then the API.
export const useFavoriteTokens = (network: Network, ids: string[], known: Token[]): Token[] => {
  const { chainRegistry, exploreService } = useContainer();
  const missing = useMemo(() => ids.filter(id => !known.some(token => token.id === id)), [ids, known]);
  const registry = useQueries({
    queries: missing.map(id => ({
      queryKey: queryKeys.tokenLookup(network.id, id),
      queryFn: () => chainRegistry.assets(network).findToken(id, network),
      staleTime: Infinity,
    })),
  });
  const dex = useSwapTokensQuery(network, missing.length > 0);
  const dexLoading = dex.isPending && dex.fetchStatus !== 'idle';
  const dexTokenOf = (id: string): Token | undefined => {
    const match = dex.data?.find(item => item.id === id && item.networkId === network.id);

    return match ? toDexToken(match) : undefined;
  };
  const api = useQueries({
    queries: missing.map((id, index) => ({
      queryKey: queryKeys.exploreToken(network.id, id),
      queryFn: () => exploreService.getToken(network, id),
      // Only for tokens neither the registry nor the DEX list knows.
      enabled: exploreService.isSupported(network) && (registry[index]?.isFetched ?? false) && !registry[index]?.data && !dexLoading && !dexTokenOf(id),
      staleTime: Infinity,
    })),
  });

  return ids
    .map((id) => {
      const index = missing.indexOf(id);

      return known.find(token => token.id === id) ?? registry[index]?.data ?? dexTokenOf(id) ?? api[index]?.data ?? undefined;
    })
    .filter((token): token is Token => Boolean(token));
};
