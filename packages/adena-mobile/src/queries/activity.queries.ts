import { InfiniteData, useInfiniteQuery, UseInfiniteQueryResult, useQuery, UseQueryOptions, UseQueryResult } from '@tanstack/react-query';

import { useContainer } from '../di/container-provider';
import { Account } from '../domain/account';
import { Activity, ActivityFilter, ActivityFilterKind, ActivityStatus, ActivitySwap, isExchangeActivity } from '../domain/activity';
import { Network } from '../domain/network';
import { Page } from '../domain/nft';
import { ActivityService } from '../services/activity.service';
import { NO_ID_KEY, queryKeys } from './query-keys';

export const filterKey = (filter: ActivityFilter): string => (filter.kind === ActivityFilterKind.GRC20 ? `grc20:${filter.tokenId}` : filter.kind);

export const useActivitiesQuery = (account: Account | null, network: Network, filter: ActivityFilter): UseInfiniteQueryResult<InfiniteData<Page<Activity>, unknown>, Error> => {
  const { activityService } = useContainer();

  return useInfiniteQuery({
    queryKey: queryKeys.activities(network.id, account?.id ?? NO_ID_KEY, filterKey(filter)),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => activityService.getActivities(account as Account, network, filter, pageParam),
    getNextPageParam: page => (page.hasNext ? page.cursor : undefined),
    enabled: Boolean(account) && activityService.isSupported(network),
    refetchInterval: 15_000,
  });
};

const DETAIL_RETRY_MS = 60_000;
// A detail still empty after this many answers (e.g. a route the API does not summarize) is left alone while shown.
const DETAIL_RETRY_LIMIT = 10;

// Swap and wrap amounts missing from the history list are read once from the transaction detail.
export const activitySwapQueryOptions = (activityService: ActivityService, activity: Activity, network: Network): UseQueryOptions<ActivitySwap | null, Error> => ({
  queryKey: queryKeys.activitySwap(network.id, activity.hash),
  queryFn: (): Promise<ActivitySwap | null> => activityService.getSwap(activity.hash, network, activity.type),
  enabled: isExchangeActivity(activity.type) && !activity.swap && activity.status === ActivityStatus.SUCCESS,
  // A transaction detail the API has not filled in yet (null) is asked again every minute while shown, and on the next mount.
  staleTime: query => (query.state.data === null ? DETAIL_RETRY_MS : Infinity),
  refetchInterval: query => (query.state.data === null && query.state.dataUpdateCount < DETAIL_RETRY_LIMIT ? DETAIL_RETRY_MS : false),
});

export const useActivitySwapQuery = (activity: Activity, network: Network, available = true): UseQueryResult<ActivitySwap | null, Error> => {
  const { activityService } = useContainer();
  const options = activitySwapQueryOptions(activityService, activity, network);

  return useQuery({ ...options, enabled: available && options.enabled });
};
