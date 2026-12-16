import { useMemo } from 'react';

import { ChatRankingView } from '../components/view-models';
import { Account } from '../domain/account';
import { AiRankedToken, AiRanking } from '../domain/ai';
import { Network } from '../domain/network';
import { Token, TokenPrice, tokenPriceKey, TokenType } from '../domain/token';
import { findActivityToken } from '../presenters/activity.presenter';
import { toRankingView } from '../presenters/ranking.presenter';
import { useTokenListQuery, useTokenPricesQuery } from '../queries/token.queries';

// A token the wallet does not list: enough to draw a row and ask for a price, without an icon.
const unlistedToken = (item: AiRankedToken, network: Network): Token => ({
  id: item.path,
  networkId: network.id,
  family: network.family,
  type: TokenType.GRC20,
  name: item.name,
  symbol: item.symbol,
  decimals: item.decimals,
  pkgPath: item.path,
  isNative: false,
});

// Draws the rankings an assistant lookup returned, one per card: the app's own token data (icon, price, change) where
// the wallet lists the token, the lookup's own symbol and name where it does not.
export const useChatRankings = (
  account: Account | null,
  network: Network,
  sets: Record<string, AiRanking>,
): Record<string, ChatRankingView> => {
  const listed = useTokenListQuery(account, network).data;
  const tokens = useMemo(() => listed ?? [], [listed]);
  const tokenOf = useMemo(() => (item: AiRankedToken): Token => findActivityToken(item.path, tokens) ?? unlistedToken(item, network), [tokens, network]);
  const rankedTokens = useMemo(
    () => Object.values(sets).flatMap(ranking => ranking.kind === 'tokens' ? ranking.items.map(tokenOf) : []),
    [sets, tokenOf],
  );
  const prices = useTokenPricesQuery(network, rankedTokens);
  const pricesLoading = prices.isPending && prices.fetchStatus !== 'idle';

  return useMemo(() => {
    const pricing = {
      tokenOf,
      priceOf: (token: Token): TokenPrice | undefined => prices.data?.[tokenPriceKey(token.id, token.networkId)],
      priceLoading: pricesLoading,
    };

    return Object.fromEntries(Object.entries(sets).map(([key, ranking]) => [key, toRankingView(ranking, pricing)]));
  }, [sets, tokenOf, prices.data, pricesLoading]);
};
