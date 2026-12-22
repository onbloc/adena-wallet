import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';

import { AppContainer } from '../../../src/di/container';
import { ContainerProvider } from '../../../src/di/container-provider';
import { Activity, ActivityFilter, ActivityFilterKind } from '../../../src/domain/activity';
import { useActivityList } from '../../../src/hooks/use-activity-list';
import { groupActivities } from '../../../src/presenters/activity.presenter';
import { activitySwapQueryOptions, useActivitiesQuery } from '../../../src/queries/activity.queries';
import { useActivityRetryStore } from '../../../src/stores/activity-retry.store';
import { createTestQueryClient } from '../../helpers/query-wrapper';

jest.mock('../../../src/hooks/use-wallet-snapshot', () => ({ useWalletSnapshot: () => ({ account: { id: 'acc' }, network: { id: 'net' } }) }));
jest.mock('../../../src/queries/activity.queries', () => ({ ...jest.requireActual('../../../src/queries/activity.queries'), useActivitiesQuery: jest.fn() }));
jest.mock('../../../src/presenters/activity.presenter', () => ({
  groupActivities: jest.fn(() => []),
  toActivitySectionViews: jest.fn(() => [{ title: 'Today', items: [] }]),
}));

const filter = { kind: ActivityFilterKind.ALL } as const;

const query = (overrides: object = {}) => ({
  data: undefined,
  error: null,
  isPending: false,
  fetchStatus: 'idle',
  hasNextPage: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  isFetching: false,
  isRefetching: false,
  fetchNextPage: jest.fn(),
  refetch: jest.fn().mockResolvedValue('refetched'),
  ...overrides,
});

describe('useActivityList', () => {
  const isSupported = jest.fn(() => true);
  const getSwap = jest.fn();
  const container = { activityService: { isSupported, getSwap } } as unknown as AppContainer;
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={createTestQueryClient()}>
      <ContainerProvider container={container}>{children}</ContainerProvider>
    </QueryClientProvider>
  );

  beforeEach(() => {
    jest.clearAllMocks();
    useActivityRetryStore.setState({ failedAtPages: {} });
  });

  it('is loading only while a pending query is fetching', async () => {
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ isPending: true, fetchStatus: 'fetching' }));
    const { result, rerender } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    expect(result.current.listProps).toMatchObject({ loading: true, hasMore: false, supported: true, error: undefined });
    expect(groupActivities).toHaveBeenCalledWith([], []);

    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ isPending: true, fetchStatus: 'idle' }));
    await rerender(undefined);
    expect(result.current.listProps.loading).toBe(false);
  });

  it('flattens pages, opens known hashes and loads more', async () => {
    const activities = [{ hash: 'h1' }, { hash: 'h2' }];
    const q = query({ data: { pages: [{ items: [activities[0]] }, { items: [activities[1]] }] }, hasNextPage: true, isFetchingNextPage: true, isRefetching: true });
    const onOpen = jest.fn();

    (useActivitiesQuery as jest.Mock).mockReturnValue(q);
    const { result } = await renderHook(() => useActivityList(filter, [], onOpen), { wrapper });

    expect(groupActivities).toHaveBeenCalledWith(activities, []);
    expect(result.current.listProps).toMatchObject({ sections: [{ title: 'Today', items: [] }], hasMore: true, loadingMore: true });
    expect(result.current.refreshing).toBe(true);
    result.current.listProps.onOpen('h2');
    result.current.listProps.onOpen('missing');
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(activities[1], 'net');
    result.current.listProps.onLoadMore();
    expect(q.fetchNextPage).toHaveBeenCalled();
    await act(async () => {
      await expect(result.current.refetch()).resolves.toBe('refetched');
    });
  });

  it('surfaces errors and unsupported networks', async () => {
    isSupported.mockReturnValueOnce(false);
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ error: new Error('indexer down') }));
    const { result } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    expect(result.current.listProps).toMatchObject({ supported: false, error: 'indexer down' });
  });

  it('fills swap and wrap amounts missing from the list from the transaction detail', async () => {
    const exchange = (hash: string, type: Activity['type'], overrides: Partial<Activity> = {}): Activity =>
      ({ hash, type, title: 'x', status: 'SUCCESS', direction: 'none', ...overrides });
    const listedSwap = { sent: { value: '1', denom: 'ugnot' }, received: { value: '2', denom: 'foo' } };
    const fetched = { sent: { value: '5', denom: 'wugnot' }, received: { value: '5', denom: 'ugnot' } };
    const items = [
      exchange('unwrap', 'UNWRAP'),
      exchange('failed', 'SWAP', { status: 'FAIL' }),
      exchange('known', 'SWAP', { swap: listedSwap }),
      exchange('call', 'CONTRACT_CALL'),
    ];
    const onOpen = jest.fn();

    getSwap.mockResolvedValue(fetched);
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items }] } }));
    const { result } = await renderHook(() => useActivityList(filter, [], onOpen), { wrapper });

    await waitFor(() => expect(groupActivities).toHaveBeenLastCalledWith([{ ...items[0], swap: fetched, amount: fetched.sent }, items[1], items[2], items[3]], []));
    expect(getSwap).toHaveBeenCalledTimes(1);
    expect(getSwap).toHaveBeenCalledWith('unwrap', { id: 'net' }, 'UNWRAP');
    result.current.listProps.onOpen('unwrap');
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ hash: 'unwrap', swap: fetched }), 'net');
  });

  it('reads at most 20 missing details, newest first, and none for a failed row', async () => {
    const swaps = Array.from({ length: 25 }, (_, index): Activity => ({ hash: `s${index}`, type: 'SWAP', title: 'Swapped', status: 'SUCCESS', direction: 'none' }));
    const failed: Activity = { hash: 'failed', type: 'WRAP', title: 'Wrapped', status: 'FAIL', direction: 'none' };

    getSwap.mockResolvedValue(null);
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [failed, ...swaps] }] } }));
    await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    await waitFor(() => expect(getSwap).toHaveBeenCalledTimes(20));
    expect(getSwap.mock.calls.map(call => call[0])).toEqual(swaps.slice(0, 20).map(item => item.hash));
  });

  it('asks again every minute while the API has no transaction detail yet, and stops once the amounts arrive', async () => {
    jest.useFakeTimers();

    try {
      const row: Activity = { hash: 'late', type: 'SWAP', title: 'Swapped', status: 'SUCCESS', direction: 'none' };
      const fetched = { sent: { value: '62000000', denom: 'ugnot' }, received: { value: '7', denom: 'gns' } };

      getSwap.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(fetched);
      (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [row] }] } }));
      await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(getSwap).toHaveBeenCalledTimes(1);
      expect(groupActivities).toHaveBeenLastCalledWith([row], []);

      // Still mounted: the next minutes retry without a remount.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(59_000);
      });
      expect(getSwap).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
      });
      expect(getSwap).toHaveBeenCalledTimes(2);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(getSwap).toHaveBeenCalledTimes(3);
      await waitFor(() => expect(groupActivities).toHaveBeenLastCalledWith([{ ...row, swap: fetched, amount: fetched.sent }], []));

      await act(async () => {
        await jest.advanceTimersByTimeAsync(300_000);
      });
      expect(getSwap).toHaveBeenCalledTimes(3);
    }
    finally {
      jest.useRealTimers();
    }
  });

  it.each([
    ['a failed next page', true],
    ['a failed refresh', false],
  ])('retries %s with the matching request', async (_name, nextPage) => {
    const q = query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: nextPage });

    (useActivitiesQuery as jest.Mock).mockReturnValue(q);
    const { result } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    expect(result.current.listProps).toMatchObject({ loaded: true, loadMoreFailed: nextPage });
    result.current.listProps.onRetry();
    expect(q.fetchNextPage).toHaveBeenCalledTimes(nextPage ? 1 : 0);
    expect(q.refetch).toHaveBeenCalledTimes(nextPage ? 0 : 1);
  });

  it('keeps remembering a failed next page through a 15s poll that fails too, and still retries the next page', async () => {
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: true }));
    const { result, rerender } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    await waitFor(() => expect(result.current.listProps.loadMoreFailed).toBe(true));

    // The poll retries as a plain refetch (no forward direction), so react-query's own flag clears, but it fails too.
    const polled = query({ data: { pages: [{ items: [] }] }, error: new Error('offline again'), isFetchNextPageError: false });

    (useActivitiesQuery as jest.Mock).mockReturnValue(polled);
    await rerender(undefined);

    expect(result.current.listProps.loadMoreFailed).toBe(true);
    expect(result.current.listProps.hasMore).toBe(false);
    result.current.listProps.onRetry();
    expect(polled.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(polled.refetch).not.toHaveBeenCalled();
  });

  it('keeps remembering a failed next page after an unrelated 15s poll succeeds', async () => {
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: true, hasNextPage: true }));
    const { result, rerender } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    await waitFor(() => expect(result.current.listProps.loadMoreFailed).toBe(true));

    // The poll only re-fetched the page already cached; the failed next page never loaded.
    const polled = query({ data: { pages: [{ items: [] }] }, hasNextPage: true });

    (useActivitiesQuery as jest.Mock).mockReturnValue(polled);
    await rerender(undefined);

    expect(result.current.listProps).toMatchObject({ error: undefined, loadMoreFailed: true });
    result.current.listProps.onRetry();
    expect(polled.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(polled.refetch).not.toHaveBeenCalled();
  });

  it('forgets a failed next page once the failed page actually loads', async () => {
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: true, hasNextPage: true }));
    const { result, rerender } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    await waitFor(() => expect(result.current.listProps.loadMoreFailed).toBe(true));

    const loaded = query({ data: { pages: [{ items: [] }, { items: [] }] }, hasNextPage: true });

    (useActivitiesQuery as jest.Mock).mockReturnValue(loaded);
    await rerender(undefined);

    expect(result.current.listProps).toMatchObject({ error: undefined, loadMoreFailed: false });
    result.current.listProps.onRetry();
    expect(loaded.refetch).toHaveBeenCalledTimes(1);
  });

  it('forgets a failed next page when a refresh shows there is no next page', async () => {
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: true, hasNextPage: true }));
    const { result, rerender } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    await waitFor(() => expect(result.current.listProps.loadMoreFailed).toBe(true));

    const noMore = query({ data: { pages: [{ items: [] }] }, hasNextPage: false });

    (useActivitiesQuery as jest.Mock).mockReturnValue(noMore);
    await rerender(undefined);

    expect(result.current.listProps).toMatchObject({ error: undefined, loadMoreFailed: false, hasMore: false });
  });

  it('forgets a failed next page when the account/network/filter scope changes', async () => {
    (useActivitiesQuery as jest.Mock).mockReturnValue(query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: true }));
    const { result, rerender } = await renderHook(({ filter: current }: { filter: ActivityFilter }) => useActivityList(current, [], jest.fn()), { wrapper, initialProps: { filter } });

    await waitFor(() => expect(result.current.listProps.loadMoreFailed).toBe(true));

    // A different filter (e.g. switching token or network) still carries the same error, but is a new scope.
    const otherScope = query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetchNextPageError: false });

    (useActivitiesQuery as jest.Mock).mockReturnValue(otherScope);
    await rerender({ filter: { kind: 'grc20', tokenId: 't', pkgPath: 'p' } as never });

    expect(result.current.listProps.loadMoreFailed).toBe(false);
    result.current.listProps.onRetry();
    expect(otherScope.refetch).toHaveBeenCalledTimes(1);
    expect(otherScope.fetchNextPage).not.toHaveBeenCalled();
  });

  it('shows "retrying" only for a user-started retry, not the background poll, and guards against a second request', async () => {
    const q = query({ data: { pages: [{ items: [] }] }, error: new Error('offline') });

    (useActivitiesQuery as jest.Mock).mockReturnValue(q);
    const { result, rerender } = await renderHook(() => useActivityList(filter, [], jest.fn()), { wrapper });

    expect(result.current.listProps.retrying).toBe(false);

    // The background poll is fetching on its own; the hook never started it.
    const polling = query({ data: { pages: [{ items: [] }] }, error: new Error('offline'), isFetching: true });

    (useActivitiesQuery as jest.Mock).mockReturnValue(polling);
    await rerender(undefined);
    expect(result.current.listProps.retrying).toBe(false);
    result.current.listProps.onRetry();
    expect(polling.refetch).not.toHaveBeenCalled();

    const idle = query({ data: { pages: [{ items: [] }] }, error: new Error('offline') });

    (useActivitiesQuery as jest.Mock).mockReturnValue(idle);
    await rerender(undefined);
    await act(async () => {
      result.current.listProps.onRetry();
    });
    expect(result.current.listProps.retrying).toBe(true);
    expect(idle.refetch).toHaveBeenCalledTimes(1);
  });
});

describe('activitySwapQueryOptions', () => {
  const service = { getSwap: jest.fn() } as never;
  const network = { id: 'net' } as never;
  const activity: Activity = { hash: 'h', type: 'SWAP', title: 'Swapped', status: 'SUCCESS', direction: 'none' };

  it('asks again later for a transaction detail the API has not filled in yet, and never for a failed or known one', () => {
    const { staleTime, enabled } = activitySwapQueryOptions(service, activity, network);
    const stale = staleTime as (query: { state: { data: unknown } }) => number;

    expect(enabled).toBe(true);
    expect(stale({ state: { data: null } })).toBe(60_000);
    expect(stale({ state: { data: { sent: {}, received: {} } } })).toBe(Infinity);
    const interval = activitySwapQueryOptions(service, activity, network).refetchInterval as (query: { state: { data: unknown; dataUpdateCount: number } }) => number | false;

    expect(interval({ state: { data: null, dataUpdateCount: 1 } })).toBe(60_000);
    expect(interval({ state: { data: null, dataUpdateCount: 9 } })).toBe(60_000);
    // A detail that stays empty stops being polled.
    expect(interval({ state: { data: null, dataUpdateCount: 10 } })).toBe(false);
    expect(interval({ state: { data: { sent: {}, received: {} }, dataUpdateCount: 1 } })).toBe(false);
    expect(activitySwapQueryOptions(service, { ...activity, status: 'FAIL' }, network).enabled).toBe(false);
    expect(activitySwapQueryOptions(service, { ...activity, swap: { sent: { value: '1', denom: 'a' }, received: { value: '1', denom: 'b' } } }, network).enabled).toBe(false);
  });
});
