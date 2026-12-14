import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useContainer } from '../di/container-provider';
import { ChartRange, TokenMarketData } from '../domain/market';
import { Network } from '../domain/network';
import { AssetView } from '../presenters/asset.presenter';
import { buildPortfolioSeries } from '../presenters/portfolio.presenter';
import { queryKeys } from '../queries/query-keys';

const MARKET_STALE_MS = 60_000;

// Today's portfolio value line for the balance card; empty until every held, priced token's 1D history settles.
export const usePortfolioSeries = (assets: AssetView[], network: Network, enabled: boolean): number[] => {
  const { marketDataService } = useContainer();
  const holdings = useMemo(
    () => (enabled && marketDataService.isSupported(network) ? assets.filter(asset => asset.amount !== undefined && (asset.usdValue ?? 0) > 0) : []),
    [assets, enabled, marketDataService, network],
  );
  // Same key and source as the token details chart, so the two share the cache.
  const charts = useQueries({
    queries: holdings.map(asset => ({
      queryKey: queryKeys.marketData(network.id, asset.token.id, ChartRange.ONE_DAY),
      queryFn: (): Promise<TokenMarketData> => marketDataService.getMarketData(asset.token, network, ChartRange.ONE_DAY),
      staleTime: MARKET_STALE_MS,
    })),
  });

  // A few dozen points per held token, cheap enough to rebuild on every render.
  if (holdings.length === 0 || charts.some(chart => chart.isPending)) {
    return [];
  }

  return buildPortfolioSeries(holdings.map((asset, index) => ({
    quantity: Number(asset.amount) / 10 ** asset.token.decimals,
    currentUsd: asset.usdValue ?? 0,
    chart: charts[index]?.data?.chart ?? [],
  })));
};
