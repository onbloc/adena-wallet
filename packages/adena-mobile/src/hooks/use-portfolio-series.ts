import { QueryObserverResult, useQueries, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useContainer } from '../di/container-provider';
import { ChartRange, PricePoint, TokenMarketData } from '../domain/market';
import { Network } from '../domain/network';
import { AssetView } from '../presenters/asset.presenter';
import { buildPortfolioSeries } from '../presenters/portfolio.presenter';
import { queryKeys } from '../queries/query-keys';
import { RANGE_WINDOWS } from '../repositories/market-data.repository';

const MARKET_STALE_MS = 60_000;
// The 1D chart moves in 15-minute candles; a few minutes keeps the line current without polling each candle.
const MARKET_REFRESH_MS = 5 * 60_000;
const CANDLE_MS = RANGE_WINDOWS[ChartRange.ONE_DAY].interval * 1000;

export interface UsePortfolioSeriesReturn {
  series: number[];
  refetch: () => Promise<unknown>;
}

interface ChartState {
  pending: boolean;
  charts: (PricePoint[] | undefined)[];
}

// Module-level so useQueries keeps one combine function and shares the result while the charts are unchanged.
const combineCharts = (results: QueryObserverResult<TokenMarketData>[]): ChartState => ({
  pending: results.some(result => result.isPending),
  charts: results.map(result => result.data?.chart),
});

// Today's portfolio value line for the balance card; empty until every held, priced token's 1D history settles.
export const usePortfolioSeries = (assets: AssetView[], network: Network, enabled: boolean): UsePortfolioSeriesReturn => {
  const { marketDataService } = useContainer();
  const queryClient = useQueryClient();
  const holdings = useMemo(
    () => (enabled && marketDataService.isSupported(network) ? assets.filter(asset => asset.amount !== undefined && (asset.usdValue ?? 0) > 0) : []),
    [assets, enabled, marketDataService, network],
  );
  // Same key and source as the token details chart, so the two share the cache.
  const { pending, charts } = useQueries({
    queries: holdings.map(asset => ({
      queryKey: queryKeys.marketData(network.id, asset.token.id, ChartRange.ONE_DAY),
      queryFn: (): Promise<TokenMarketData> => marketDataService.getMarketData(asset.token, network, ChartRange.ONE_DAY),
      staleTime: MARKET_STALE_MS,
      refetchInterval: MARKET_REFRESH_MS,
    })),
    combine: combineCharts,
  });

  const series = useMemo(() => (holdings.length === 0 || pending
    ? []
    : buildPortfolioSeries(holdings.map((asset, index) => ({
        quantity: Number(asset.amount) / 10 ** asset.token.decimals,
        currentUsd: asset.usdValue ?? 0,
        chart: charts[index] ?? [],
      })), CANDLE_MS)), [charts, holdings, pending]);

  const refetch = (): Promise<unknown> => Promise.all(holdings.map(asset => queryClient.refetchQueries({
    queryKey: queryKeys.marketData(network.id, asset.token.id, ChartRange.ONE_DAY),
    exact: true,
  })));

  return { series, refetch };
};
