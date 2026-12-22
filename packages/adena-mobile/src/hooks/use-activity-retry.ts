import { useEffect, useState } from 'react';

// The shape both useInfiniteQuery and useQuery results expose that this hook needs.
export interface RetryableActivityQuery {
  isFetchNextPageError: boolean;
  error: unknown;
  isFetching: boolean;
  fetchNextPage: () => unknown;
  refetch: () => unknown;
}

export interface ActivityRetry {
  // A failed next page, remembered past the 15s poll (which can fail too, clearing react-query's
  // own fetch direction) until the next page succeeds, any refetch succeeds, or `scope` changes.
  loadMoreFailed: boolean;
  // True only for a retry the user started, not the background poll.
  retrying: boolean;
  onRetry: () => void;
}

// Shared between the Activity tab and the account profile's activity list.
export const useActivityRetry = (query: RetryableActivityQuery, scope: string): ActivityRetry => {
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    setLoadMoreFailed(false);
  }, [scope]);

  useEffect(() => {
    if (query.isFetchNextPageError) {
      setLoadMoreFailed(true);
    }
    else if (!query.error) {
      setLoadMoreFailed(false);
    }
  }, [query.isFetchNextPageError, query.error]);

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
