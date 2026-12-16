import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { ChatAssetOwner, ChatLookupView } from '../components/view-models';
import { useContainer } from '../di/container-provider';
import { AiLookupCard } from '../domain/ai';
import { findActivityToken } from '../presenters/activity.presenter';
import { lookupOrders, lookupTokenPaths, toLookupView } from '../presenters/chat-lookup.presenter';
import { queryKeys } from '../queries/query-keys';
import { useTokenListQuery } from '../queries/token.queries';
import { WalletSnapshot } from './use-wallet-snapshot';

const SWAP_TOKENS_STALE_MS = 5 * 60_000;

// Draws the GnoSwap order and liquidity lookups. Their tokens come as paths only, so amounts are formatted with the
// decimals of the wallet's own token list, then of GnoSwap's token list (fetched only when a path is not in the
// wallet's); a path in neither stays a raw amount.
export const useChatLookups = (wallet: WalletSnapshot, cards: Record<string, AiLookupCard>): Record<string, ChatLookupView> => {
  const { swapService } = useContainer();
  const { account, network, address } = wallet;
  const listed = useTokenListQuery(account, network).data;
  const walletTokens = useMemo(() => listed ?? [], [listed]);
  const orders = useMemo(() => lookupOrders(Object.values(cards)), [cards]);
  const unresolved = useMemo(
    () => Object.values(cards).some(card => lookupTokenPaths(card, orders).some(path => !findActivityToken(path, walletTokens))),
    [cards, orders, walletTokens],
  );
  const swapTokens = useQuery({
    queryKey: queryKeys.swapTokens(network.id),
    queryFn: () => swapService.getTokens(network),
    enabled: unresolved && swapService.isSupported(network),
    staleTime: SWAP_TOKENS_STALE_MS,
  }).data;
  const tokens = useMemo(() => [...walletTokens, ...(swapTokens ?? [])], [walletTokens, swapTokens]);

  return useMemo(() => {
    const owner = (target: string): ChatAssetOwner => ({ address: target, name: target.toLowerCase() === address.toLowerCase() ? account?.name : undefined });

    return Object.fromEntries(Object.entries(cards).map(([id, card]) => [id, toLookupView(card, { tokens, owner, orders })]));
  }, [cards, tokens, orders, address, account?.name]);
};
