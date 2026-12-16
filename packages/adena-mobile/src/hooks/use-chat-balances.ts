import { useMemo } from 'react';

import { AssetItemView, ChatAssetOwner } from '../components/view-models';
import { Account } from '../domain/account';
import { AiBalanceAsset } from '../domain/ai';
import { Network } from '../domain/network';
import { Token, tokenPriceKey, TokenType } from '../domain/token';
import { findActivityToken } from '../presenters/activity.presenter';
import { sortAssets, toAssetItem, toAssetView } from '../presenters/asset.presenter';
import { useTokenListQuery, useTokenPricesQuery } from '../queries/token.queries';

// The balances of one lookup and the account they belong to.
export interface ChatBalanceSet {
  account: string;
  assets: AiBalanceAsset[];
  // Some balances of the account are not listed.
  partial?: boolean;
}

export interface ChatBalanceViews {
  items: AssetItemView[];
  // Only the wallet's own balances of tokens it lists open a token page.
  openKeys: string[];
  owner: ChatAssetOwner;
}

// A token the wallet does not list (another address's holding): enough to draw a row, without icon or price.
const unlistedToken = (asset: AiBalanceAsset, network: Network): Token => ({
  id: asset.assetId,
  networkId: network.id,
  family: network.family,
  type: asset.kind === 'native' ? TokenType.NATIVE : TokenType.GRC20,
  name: asset.symbol,
  symbol: asset.symbol,
  decimals: asset.decimals,
  denom: asset.kind === 'native' ? asset.assetId : undefined,
  pkgPath: asset.kind === 'token' ? asset.assetId : undefined,
  isNative: asset.kind === 'native',
});

// Draws the balances an assistant lookup returned like the home token list: the wallet's own token data (icon, name,
// price) where it lists the token, the lookup's own symbol and decimals where it does not.
export const useChatBalances = (
  account: Account | null,
  network: Network,
  ownAddress: string,
  sets: Record<string, ChatBalanceSet>,
): { views: Record<string, ChatBalanceViews>; tokenIdOf: (key: string) => string | undefined } => {
  const listed = useTokenListQuery(account, network).data;
  const tokens = useMemo(() => listed ?? [], [listed]);
  const resolved = useMemo(
    () => Object.fromEntries(Object.entries(sets).map(([messageId, set]) => [
      messageId,
      set.assets.map(asset => ({ asset, token: findActivityToken(asset.assetId, tokens) ?? unlistedToken(asset, network) })),
    ])),
    [sets, tokens, network],
  );
  const prices = useTokenPricesQuery(network, useMemo(() => Object.values(resolved).flatMap(rows => rows.map(row => row.token)), [resolved]));
  const pricesLoading = prices.isPending && prices.fetchStatus !== 'idle';

  const views = useMemo(() => Object.fromEntries(Object.entries(resolved).map(([messageId, rows]) => {
    const own = sets[messageId].account.toLowerCase() === ownAddress.toLowerCase();
    const items = sortAssets(rows.map(({ asset, token }) => toAssetView(token, asset.amount, prices.data?.[tokenPriceKey(token.id, token.networkId)], false, pricesLoading))).map(toAssetItem);

    return [messageId, {
      items,
      openKeys: own ? items.filter(item => tokens.some(token => token.id === item.key)).map(item => item.key) : [],
      owner: { address: sets[messageId].account, name: own ? account?.name : undefined },
    }];
  })), [resolved, prices.data, pricesLoading, sets, ownAddress, account?.name, tokens]);

  // Only a token the wallet lists has a page to open.
  const tokenIdOf = (key: string): string | undefined => tokens.find(token => token.id === key)?.id;

  return { views, tokenIdOf };
};
