import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useMemo, useState } from 'react';
import { Share } from 'react-native';

import { TokenDetailsPage, TokenDetailsUnavailablePage, TokenMarketView } from '../../../components/pages';
import { FEATURES } from '../../../config/features';
import { useContainer } from '../../../di/container-provider';
import { isWatchAccount } from '../../../domain/account';
import { CHART_RANGES, ChartRange } from '../../../domain/market';
import { tokenPriceKey, TokenType } from '../../../domain/token';
import { useFavorites } from '../../../hooks/use-favorites';
import { usePullToRefresh } from '../../../hooks/use-pull-to-refresh';
import { useUnlistedToken } from '../../../hooks/use-unlisted-token';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { MainStackParamList } from '../../../navigation/types';
import { toAssetItem, toAssetView } from '../../../presenters/asset.presenter';
import { useMarketDataQuery, useTokenInfoQuery } from '../../../queries/market.queries';
import { queryKeys } from '../../../queries/query-keys';
import { useTokenBalancesQuery, useTokenPricesQuery } from '../../../queries/token.queries';
import { useToastStore } from '../../../stores/toast.store';
import { tokenExplorerUrl } from '../../../utils/explorer';
import { formatTokenChange, formatTokenPriceUSD } from '../../../utils/price';

export const TokenDetailsScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'TokenDetails'>): ReactElement => {
  const { tokenId } = route.params;
  const { account, network, allTokens, tokensLoading } = useWalletAssets();
  const viewOnly = isWatchAccount(account);
  const showToast = useToastStore(state => state.show);
  const { favoriteService, marketDataService, onrampService, tokenService } = useContainer();
  const favorites = useFavorites(network.id);
  const queryClient = useQueryClient();
  const walletToken = allTokens.find(item => item.id === tokenId);
  const unlisted = useUnlistedToken(account, network, tokenId, !walletToken && !tokensLoading);
  const token = walletToken ?? unlisted.token;
  const tokens = useMemo(() => (token ? [token] : []), [token]);
  const balances = useTokenBalancesQuery(account, network, tokens);
  const prices = useTokenPricesQuery(network, tokens);
  const [range, setRange] = useState<ChartRange>(ChartRange.ONE_DAY);
  const market = useMarketDataQuery(token, network, range);
  const info = useTokenInfoQuery(token, network);

  const pull = usePullToRefresh(() => Promise.all([balances.refetch(), market.refetch(), info.refetch()]));

  if (!token) {
    return <TokenDetailsUnavailablePage loading={tokensLoading || unlisted.loading} onBack={navigation.goBack} />;
  }

  const view = toAssetView(token, balances.data?.[token.id], prices.data?.[tokenPriceKey(token.id, network.id)], balances.isPending);
  // Header, chart and About wait for both first loads; a range switch only dims the current values.
  const firstLoad = market.isPending || info.isPending;
  const data = market.data;
  const priceUsd = data?.priceUsd ?? prices.data?.[tokenPriceKey(token.id, network.id)]?.usd;
  const change = data?.changePercent;
  // The wallet's own links lead (Gnoscan for GRC20, then the curated website); before they load, Gnoscan alone.
  const shareUrl = info.data?.links[0]?.url ?? (token.type === TokenType.GRC20 ? tokenExplorerUrl(network, token.id) : null);
  const marketView: TokenMarketView = {
    priceLabel: priceUsd === undefined ? undefined : formatTokenPriceUSD(priceUsd),
    changeLabel: change === undefined ? undefined : formatTokenChange(change),
    changeColor: change === undefined || Math.abs(change) < 0.01 ? 'secondary' : change > 0 ? 'success' : 'error',
    chart: data?.chart.map(point => point.priceUsd) ?? [],
    loading: firstLoad,
    updating: !firstLoad && market.isPlaceholderData && market.isFetching,
    emptyLabel: market.isError ? 'Price history could not be loaded' : marketDataService.isSupported(network) ? 'No price history yet' : 'Price history is not available on this network',
  };

  const handleSend = (): void => navigation.navigate('SendRecipient', { tokenId: token.id });

  const handleReceive = (): void => navigation.navigate('Receive');

  const handleBuy = (): void => navigation.navigate('BuyCrypto', { tokenId: token.id });

  // Same flag as the Manage tokens switch; a hidden token moves under Home's "Hidden tokens".
  const handleToggleHidden = (): void => {
    if (!account || !walletToken) {
      return;
    }

    tokenService.setVisibility(account, network, walletToken.id, !walletToken.visible);
    queryClient.invalidateQueries({ queryKey: queryKeys.tokenList(network.id, account.id) });
    showToast(walletToken.visible ? `${walletToken.symbol} hidden` : `${walletToken.symbol} shown on Home`);
  };

  const handleToggleFavorite = (): void => {
    favoriteService.toggleToken(network.id, token.id);
  };

  const handleShare = (): void => {
    if (shareUrl) {
      const title = `Get ${token.symbol} on ADENA`;

      // `title` heads Android's share text, `subject` the iOS mail subject, `dialogTitle` the Android chooser.
      Share.share({ title, message: shareUrl }, { subject: title, dialogTitle: title }).catch(() => showToast('Couldn’t open the share sheet', 'error'));
    }
  };

  return (
    <TokenDetailsPage
      asset={toAssetItem(view)}
      about={firstLoad ? undefined : info.data?.about ?? token.description}
      market={marketView}
      ranges={CHART_RANGES}
      range={range}
      onRangeChange={setRange}
      balanceValueLabel={view.valueLabel}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      onSend={walletToken && !viewOnly ? handleSend : undefined}
      onReceive={walletToken ? handleReceive : undefined}
      onBuy={FEATURES.buy && walletToken && !viewOnly && onrampService.isSupported(network, token.id) ? handleBuy : undefined}
      onAdd={walletToken ? undefined : unlisted.onAdd}
      adding={unlisted.adding}
      onShare={shareUrl ? handleShare : undefined}
      hidden={walletToken ? !walletToken.visible : undefined}
      onToggleHidden={walletToken && !walletToken.isNative ? handleToggleHidden : undefined}
      favorite={favorites.tokens.includes(token.id)}
      onToggleFavorite={handleToggleFavorite}
      onBack={navigation.goBack}
    />
  );
};
