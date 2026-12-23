import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Network } from '../domain/network';
import { SwapToken } from '../domain/swap';
import { Token } from '../domain/token';
import { useExploreTokenQuery } from '../queries/explore.queries';
import { queryKeys } from '../queries/query-keys';
import { useSwapTokensQuery } from '../queries/top-tokens.queries';
import { useToastStore } from '../stores/toast.store';

export interface UnlistedToken {
  token?: Token;
  loading: boolean;
  // Only registry tokens can be added to the wallet.
  onAdd?: () => void;
  adding: boolean;
}

// Display metadata only; the DEX's own fields stay out of the token.
export const toDexToken = ({ swapPath: _swapPath, verified: _verified, priceUsd: _priceUsd, volume24hUsd: _volume, ...token }: SwapToken): Token => token;

// A token the wallet does not list (e.g. opened from Search): registry metadata first, then the network's DEX list
// (the source of Search and Home recommendations), then the API's.
export const useUnlistedToken = (account: Account | null, network: Network, tokenId: string, enabled: boolean): UnlistedToken => {
  const { chainRegistry, swapService, tokenService } = useContainer();
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  const registry = useQuery({
    queryKey: queryKeys.tokenLookup(network.id, tokenId),
    queryFn: () => chainRegistry.assets(network).findToken(tokenId, network),
    enabled,
    staleTime: Infinity,
  });
  const unregistered = enabled && registry.isFetched && !registry.data;
  const dexEnabled = unregistered && swapService.isSupported(network);
  const dex = useSwapTokensQuery(network, unregistered);
  const dexToken = useMemo(() => {
    const match = dex.data?.find(item => item.id === tokenId && item.networkId === network.id);

    return match ? toDexToken(match) : undefined;
  }, [dex.data, network.id, tokenId]);
  const dexLoading = dexEnabled && dex.isPending && dex.fetchStatus !== 'idle';
  const api = useExploreTokenQuery(network, tokenId, unregistered && !dexLoading && !dexToken);
  const add = useMutation({
    mutationFn: () => {
      if (!account) {
        throw new Error('No account selected');
      }

      return tokenService.addCustomToken(account, network, tokenId);
    },
    onSuccess: (added) => {
      if (account) {
        queryClient.invalidateQueries({ queryKey: queryKeys.tokenList(network.id, account.id) });
      }

      showToast(`${added.symbol} added`, 'success');
    },
    onError: () => showToast('Couldn’t add the token', 'error'),
  });

  return {
    token: registry.data ?? dexToken ?? api.data ?? undefined,
    loading: enabled && (registry.isPending || (!registry.data && !dexToken && (dexLoading || (api.isPending && api.fetchStatus !== 'idle')))),
    onAdd: registry.data && account ? (): void => add.mutate() : undefined,
    adding: add.isPending,
  };
};
