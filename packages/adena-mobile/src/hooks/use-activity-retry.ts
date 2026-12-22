import { useEffect, useState } from 'react';

import { useActivityRetryStore } from '../stores/activity-retry.store';

// The shape both useInfiniteQuery and useQuery results expose that this hook needs.
export interface RetryableActivityQuery {
  isFetchNextPageError: boolean;
  error: unknown;
  isFetching: boolean;
  // Whether another page exists to load, and how many are already cached — a background refetch
  // that only reloads cached pages changes neither, so it must not be mistaken for the failed page
  // having loaded.
  hasNextPage: boolean;
  pagesLoaded: number;
  fetchNextPage: () => unknown;
  refetch: () => unknown;
}

export interface ActivityRetry {
  // A failed next page, remembered past the 15s poll (which can fail too, clearing react-query's
  // own fetch direction) until the failed page actually loads, a refresh shows there is no next
  // page, or `scope` changes. Kept in a store keyed by `scope`, not local state, so every screen
  // watching the same account/network/filter query (e.g. Home and the main Activity tab) agrees.
  loadMoreFailed: boolean;
  // True only for a retry the user started, not the background poll.
  retrying: boolean;
  onRetry: () => void;
}

// Shared between the Activity tab and the account profile's activity list.
export const useActivityRetry = (query: RetryableActivityQuery, scope: string): ActivityRetry => {
  const failedAtPages = useActivityRetryStore(state => state.failedAtPages[scope]);
  const markFailed = useActivityRetryStore(state => state.markFailed);
  const clear = useActivityRetryStore(state => state.clear);
  const [retrying, setRetrying] = useState(false);
  const loadMoreFailed = failedAtPages !== undefined;

  useEffect(() => {
    if (query.isFetchNextPageError) {
      if (failedAtPages === undefined) {
        markFailed(scope, query.pagesLoaded);
      }

      return;
    }

    if (query.error) {
      // Some other fetch (e.g. the poll) failed too; keep whatever was already remembered.
      return;
    }

    if (failedAtPages !== undefined && (query.pagesLoaded > failedAtPages || !query.hasNextPage)) {
      clear(scope);
    }
  }, [query.isFetchNextPageError, query.error, query.pagesLoaded, query.hasNextPage, scope, failedAtPages, markFailed, clear]);

  useEffect(() => {
    if (!query.isFetching) {
      setRetrying(false);
    }
  }, [query.isFetching]);

  const onRetry = (): void => {
    if (query.isFetching) {
      return;
    }

    setRetrying(true);
    void (loadMoreFailed ? query.fetchNextPage() : query.refetch());
  };

  return { loadMoreFailed, retrying, onRetry };
};
