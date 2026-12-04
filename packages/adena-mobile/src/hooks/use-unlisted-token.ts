import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Network } from '../domain/network';
import { Token } from '../domain/token';
import { useExploreTokenQuery } from '../queries/explore.queries';
import { queryKeys } from '../queries/query-keys';
import { useToastStore } from '../stores/toast.store';

export interface UnlistedToken {
  token?: Token;
  loading: boolean;
  // Only registry tokens can be added to the wallet.
  onAdd?: () => void;
  adding: boolean;
}

// A token the wallet does not list (e.g. opened from Search): registry metadata first, then the API's.
export const useUnlistedToken = (account: Account | null, network: Network, tokenId: string, enabled: boolean): UnlistedToken => {
  const { chainRegistry, tokenService } = useContainer();
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  const registry = useQuery({
    queryKey: queryKeys.tokenLookup(network.id, tokenId),
    queryFn: () => chainRegistry.assets(network).findToken(tokenId, network),
    enabled,
    staleTime: Infinity,
  });
  const api = useExploreTokenQuery(network, tokenId, enabled && registry.isFetched && !registry.data);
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
    token: registry.data ?? api.data ?? undefined,
    loading: enabled && (registry.isPending || (!registry.data && api.isPending && api.fetchStatus !== 'idle')),
    onAdd: registry.data && account ? (): void => add.mutate() : undefined,
    adding: add.isPending,
  };
};
