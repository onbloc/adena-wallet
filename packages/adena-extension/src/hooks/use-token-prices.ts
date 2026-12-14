import { getTokenAssetBinding } from '@common/constants/token-price.constant';
import { keepPreviousData, QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { TokenPriceMap, TokenPriceRequest } from '@types';
import { useEffect, useMemo, useReducer } from 'react';

import { useAdenaContext } from './use-context';

// Matches the Gno balance interval so the headline value and the balances it
// is derived from never drift visibly apart.
const PRICE_REFETCH_INTERVAL = 5_000;

// A slow or hung price API must not hold the balance back for long.
const QUOTE_WAIT_LIMIT = 5_000;

const EMPTY_PRICES: TokenPriceMap = {};

// Sources that answered, failed or ran out the wait limit. Kept per query cache
// so a token-set change or a remount does not start the wait over.
const settledSourcesByClient = new WeakMap<QueryClient, Set<string>>();

function getSettledSources(queryClient: QueryClient): Set<string> {
  let settled = settledSourcesByClient.get(queryClient);
  if (!settled) {
    settled = new Set();
    settledSourcesByClient.set(queryClient, settled);
  }
  return settled;
}

/**
 * Quotes stamped with the endpoint that produced them, so a result carried over
 * from a previous source can be recognised and discarded.
 */
interface SourcedPrices {
  sourceId: string;
  prices: TokenPriceMap;
}

/**
 * USD quotes for the given tokens, refreshed in the background. `requests` may
 * be a fresh array on every render — the query is keyed on the token identities
 * it contains, not on the array reference.
 *
 * The key also carries the API source, because a network switch changes the
 * endpoint without necessarily changing the tokens on screen. `keepPreviousData`
 * smooths a change to the token set, but it would also hand back the previous
 * endpoint's quotes across such a switch, so a result is only read when its
 * stamp matches the source asking for it.
 */
export const useTokenPrices = (
  requests: TokenPriceRequest[],
): {
  tokenPrices: TokenPriceMap;
  isFetched: boolean;
  /** The latest fetch failed; retries continue on the poll interval. */
  isError: boolean;
  /**
   * A requested token can be quoted, but the current source has not answered
   * yet (bounded by QUOTE_WAIT_LIMIT). Callers that pick a layout from the
   * quotes should wait on this.
   */
  isAwaitingQuotes: boolean;
} => {
  const { tokenPriceService } = useAdenaContext();
  const sourceId = tokenPriceService.sourceId;
  const settledSources = getSettledSources(useQueryClient());

  const requestKey = useMemo(
    () =>
      requests
        // Decimals are part of the identity: they decide how a quote in another
        // asset's unit is restated, so a row whose metadata arrived late must
        // re-ask rather than keep a price computed without them.
        .map(request => `${request.tokenId}:${request.networkId}:${request.decimals ?? ''}`)
        .sort()
        .join('|'),
    [requests],
  );

  const { data, isFetched, isError, fetchStatus } = useQuery<SourcedPrices>({
    queryKey: ['token-prices', sourceId, requestKey],

    queryFn: async () => ({
      sourceId,
      prices: await tokenPriceService.getTokenPrices(requests),
    }),

    refetchInterval: PRICE_REFETCH_INTERVAL,
    enabled: requests.length > 0,
    placeholderData: keepPreviousData,
  });

  const quotable
    = sourceId !== ''
      && requests.some(request => getTokenAssetBinding(request.tokenId, request.networkId) !== null);

  const isCurrentSource = data?.sourceId === sourceId;
  // The settled set is not React state; this re-renders once the limit passes.
  const [, notifyExpired] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    if (isCurrentSource || isError) {
      settledSources.add(sourceId);
    }
  }, [settledSources, sourceId, isCurrentSource, isError]);

  // Offline (paused) fetches never error, so they are not waited on either.
  const waiting
    = quotable
      && !isCurrentSource
      && !isError
      && fetchStatus !== 'paused'
      && !settledSources.has(sourceId);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      settledSources.add(sourceId);
      notifyExpired();
    }, QUOTE_WAIT_LIMIT);
    return (): void => clearTimeout(timer);
  }, [waiting, settledSources, sourceId]);

  return {
    tokenPrices: isCurrentSource ? data.prices : EMPTY_PRICES,
    isFetched: isFetched && isCurrentSource,
    isError,
    isAwaitingQuotes: waiting,
  };
};
