import { useQueries, UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';

import { ActivityListProps } from '../components/molecules';
import { toErrorMessage } from '../core/error-message';
import { useContainer } from '../di/container-provider';
import { Activity, ActivityFilter, ActivityStatus, ActivitySwap, isExchangeActivity } from '../domain/activity';
import { Token } from '../domain/token';
import { groupActivities, toActivitySectionViews } from '../presenters/activity.presenter';
import { activitySwapQueryOptions, filterKey, useActivitiesQuery } from '../queries/activity.queries';
import { useActivityRetry } from './use-activity-retry';
import { useWalletSnapshot } from './use-wallet-snapshot';

// Newest rows only, so a long history never fans out into a burst of detail requests.
const MAX_DETAIL_LOOKUPS = 20;

const swapResults = (results: UseQueryResult<ActivitySwap | null, Error>[]): (ActivitySwap | null | undefined)[] => results.map(result => result.data);

// Paged activity for the current account/network, ready for ActivityList.
export interface UseActivityListReturn {
  listProps: ActivityListProps;
  // A first page arrived at some point; a later failed refetch keeps it.
  loaded: boolean;
  // Waiting for the network to come back (offline) before the first page.
  paused: boolean;
  refreshing: boolean;
  refetch: () => Promise<unknown>;
}

export const useActivityList = (filter: ActivityFilter, tokens: Token[], onOpen: (activity: Activity, networkId: string) => void): UseActivityListReturn => {
  const { activityService } = useContainer();
  const { account, network } = useWalletSnapshot();
  const query = useActivitiesQuery(account, network, filter);
  const retry = useActivityRetry({ ...query, pagesLoaded: query.data?.pages.length ?? 0 }, `${network.id}:${account?.id ?? ''}:${filterKey(filter)}`);
  const listed = useMemo(() => query.data?.pages.flatMap(page => page.items) ?? [], [query.data]);
  // Swap and wrap rows the list reports without amounts read them once from the transaction detail.
  const missing = useMemo(() => listed.filter(item => isExchangeActivity(item.type) && !item.swap && item.status === ActivityStatus.SUCCESS).slice(0, MAX_DETAIL_LOOKUPS), [listed]);
  const swaps = useQueries({
    queries: missing.map(item => activitySwapQueryOptions(activityService, item, network)),
    combine: swapResults,
  });
  const activities = useMemo(() => {
    const found = new Map(missing.map((item, index) => [item.hash, swaps[index]]));

    return listed.map((item) => {
      const swap = found.get(item.hash);

      return swap ? { ...item, swap, amount: item.amount ?? swap.sent } : item;
    });
  }, [listed, missing, swaps]);
  const sections = useMemo(() => toActivitySectionViews(groupActivities(activities, tokens)), [activities, tokens]);

  const listProps: ActivityListProps = {
    sections,
    supported: activityService.isSupported(network),
    loading: query.isPending && query.fetchStatus !== 'idle',
    error: query.error ? toErrorMessage(query.error) : undefined,
    loaded: query.data !== undefined,
    loadMoreFailed: retry.loadMoreFailed,
    retrying: retry.retrying,
    onRetry: retry.onRetry,
    hasMore: Boolean(query.hasNextPage),
    loadingMore: query.isFetchingNextPage,
    onLoadMore: () => query.fetchNextPage(),
    onOpen: (hash) => {
      const activity = activities.find(item => item.hash === hash);

      if (activity) {
        onOpen(activity, network.id);
      }
    },
  };

  return {
    listProps,
    loaded: query.data !== undefined,
    paused: query.fetchStatus === 'paused',
    refreshing: query.isRefetching,
    refetch: (): Promise<unknown> => query.refetch(),
  };
};
