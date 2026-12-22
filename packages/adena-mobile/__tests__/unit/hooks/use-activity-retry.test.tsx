import { act, renderHook } from '@testing-library/react-native';

import { RetryableActivityQuery, useActivityRetry } from '../../../src/hooks/use-activity-retry';
import { useActivityRetryStore } from '../../../src/stores/activity-retry.store';

const query = (overrides: Partial<RetryableActivityQuery> = {}): RetryableActivityQuery => ({
  isFetchNextPageError: false,
  error: null,
  isFetching: false,
  hasNextPage: true,
  pagesLoaded: 1,
  fetchNextPage: jest.fn(),
  refetch: jest.fn(),
  ...overrides,
});

describe('useActivityRetry', () => {
  beforeEach(() => useActivityRetryStore.setState({ failedAtPages: {} }));

  it('remembers a failed next page through a background poll that also fails', async () => {
    let q = query({ isFetchNextPageError: true, error: new Error('offline') });
    const { result, rerender } = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, 'scope'), { initialProps: { query: q } });

    expect(result.current.loadMoreFailed).toBe(true);

    // The 15s poll retries as a plain refetch (no forward direction) and fails too.
    q = query({ isFetchNextPageError: false, error: new Error('offline again') });
    await rerender({ query: q });
    expect(result.current.loadMoreFailed).toBe(true);

    await act(async () => {
      result.current.onRetry();
    });
    expect(q.fetchNextPage).toHaveBeenCalledTimes(1);
    expect(q.refetch).not.toHaveBeenCalled();
  });

  it('keeps remembering a failed next page after an unrelated refetch succeeds without loading it', async () => {
    let q = query({ isFetchNextPageError: true, error: new Error('offline'), pagesLoaded: 1, hasNextPage: true });
    const { result, rerender } = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, 'scope'), { initialProps: { query: q } });

    expect(result.current.loadMoreFailed).toBe(true);

    // The 15s poll only re-fetches pages already cached; the failed next page never loaded.
    q = query({ error: null, pagesLoaded: 1, hasNextPage: true });
    await rerender({ query: q });
    expect(result.current.loadMoreFailed).toBe(true);
    result.current.onRetry();
    expect(q.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('clears a failed next page once the failed page actually loads (the page count grows)', async () => {
    let q = query({ isFetchNextPageError: true, error: new Error('offline'), pagesLoaded: 1, hasNextPage: true });
    const { result, rerender } = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, 'scope'), { initialProps: { query: q } });

    expect(result.current.loadMoreFailed).toBe(true);

    q = query({ error: null, pagesLoaded: 2, hasNextPage: true });
    await rerender({ query: q });
    expect(result.current.loadMoreFailed).toBe(false);
  });

  it('clears a failed next page when a refresh shows there is no next page', async () => {
    let q = query({ isFetchNextPageError: true, error: new Error('offline'), pagesLoaded: 1, hasNextPage: true });
    const { result, rerender } = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, 'scope'), { initialProps: { query: q } });

    expect(result.current.loadMoreFailed).toBe(true);

    q = query({ error: null, pagesLoaded: 1, hasNextPage: false });
    await rerender({ query: q });
    expect(result.current.loadMoreFailed).toBe(false);
  });

  it('keeps a failed next page across a second observer of the same query (e.g. Home and the Activity tab)', async () => {
    const scope = 'shared-scope';
    let q = query({ isFetchNextPageError: true, error: new Error('offline'), pagesLoaded: 1, hasNextPage: true });
    const first = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, scope), { initialProps: { query: q } });

    expect(first.result.current.loadMoreFailed).toBe(true);

    // The 15s poll succeeds without loading the missing page.
    q = query({ error: null, pagesLoaded: 1, hasNextPage: true });
    await first.rerender({ query: q });
    expect(first.result.current.loadMoreFailed).toBe(true);

    // A second observer of the same query (e.g. opening the main Activity tab) mounts fresh and
    // must see the same, still-incomplete, cache.
    const second = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, scope), { initialProps: { query: q } });

    expect(second.result.current.loadMoreFailed).toBe(true);
  });

  it('does not carry a failed next page over to a different scope (account/network/filter)', async () => {
    const q = query({ isFetchNextPageError: true, error: new Error('offline') });
    const { result, rerender } = await renderHook(({ query: current, scope }: { query: RetryableActivityQuery; scope: string }) => useActivityRetry(current, scope), { initialProps: { query: q, scope: 'net-a' } });

    expect(result.current.loadMoreFailed).toBe(true);

    // A different scope is a different underlying query, so it starts with its own, unfailed, state.
    await rerender({ query: query(), scope: 'net-b' });
    expect(result.current.loadMoreFailed).toBe(false);

    // The first scope's own memory still stands.
    await rerender({ query: q, scope: 'net-a' });
    expect(result.current.loadMoreFailed).toBe(true);
  });

  it('retries a refresh failure with refetch, not fetchNextPage', async () => {
    const q = query({ error: new Error('offline') });
    const { result } = await renderHook(() => useActivityRetry(q, 'scope'));

    expect(result.current.loadMoreFailed).toBe(false);

    await act(async () => {
      result.current.onRetry();
    });
    expect(q.refetch).toHaveBeenCalledTimes(1);
    expect(q.fetchNextPage).not.toHaveBeenCalled();
  });

  it('shows "retrying" only for a retry the user started, not the background poll', async () => {
    let q = query({ error: new Error('offline') });
    const { result, rerender } = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, 'scope'), { initialProps: { query: q } });

    // The 15s poll fetches on its own; the hook never started it.
    q = query({ error: new Error('offline'), isFetching: true });
    await rerender({ query: q });
    expect(result.current.retrying).toBe(false);

    await act(async () => {
      result.current.onRetry();
    });
    expect(result.current.retrying).toBe(false);
    expect(q.refetch).not.toHaveBeenCalled();
  });

  it('shows "retrying" for a user-started retry and clears it once the fetch settles', async () => {
    let q = query({ error: new Error('offline') });
    const { result, rerender } = await renderHook(({ query: current }: { query: RetryableActivityQuery }) => useActivityRetry(current, 'scope'), { initialProps: { query: q } });

    await act(async () => {
      result.current.onRetry();
    });
    expect(result.current.retrying).toBe(true);

    q = query({ isFetching: true, error: new Error('offline') });
    await rerender({ query: q });
    expect(result.current.retrying).toBe(true);

    q = query({ error: null });
    await rerender({ query: q });
    expect(result.current.retrying).toBe(false);
  });

  it('does not start a second request while one is already in flight', async () => {
    const q = query({ error: new Error('offline'), isFetching: true });
    const { result } = await renderHook(() => useActivityRetry(q, 'scope'));

    await act(async () => {
      result.current.onRetry();
    });
    expect(q.refetch).not.toHaveBeenCalled();
    expect(q.fetchNextPage).not.toHaveBeenCalled();
  });
});
