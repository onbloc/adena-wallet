import { useEffect, useRef, useState } from 'react';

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
  // page, or `scope` changes.
  loadMoreFailed: boolean;
  // True only for a retry the user started, not the background poll.
  retrying: boolean;
  onRetry: () => void;
}

// Shared between the Activity tab and the account profile's activity list.
export const useActivityRetry = (query: RetryableActivityQuery, scope: string): ActivityRetry => {
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // The page count at the moment of failure, so a later success is believed only once it beats it.
  const failedAtPagesRef = useRef<number | null>(null);

  useEffect(() => {
    failedAtPagesRef.current = null;
    setLoadMoreFailed(false);
  }, [scope]);

  useEffect(() => {
    if (query.isFetchNextPageError) {
      failedAtPagesRef.current ??= query.pagesLoaded;
      setLoadMoreFailed(true);

      return;
    }

    if (query.error) {
      // Some other fetch (e.g. the poll) failed too; keep whatever was already remembered.
      return;
    }

    if (failedAtPagesRef.current !== null && (query.pagesLoaded > failedAtPagesRef.current || !query.hasNextPage)) {
      failedAtPagesRef.current = null;
      setLoadMoreFailed(false);
    }
  }, [query.isFetchNextPageError, query.error, query.pagesLoaded, query.hasNextPage]);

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
