import { getTokenAssetBinding } from '@common/constants/token-price.constant';
import { getTokenPriceKey } from '@common/utils/price-utils';
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { TokenPriceMap, TokenPriceRequest } from '@types';
import { useEffect, useMemo, useReducer } from 'react';

import { useAdenaContext } from './use-context';

// Matches the Gno balance interval so the headline value and the balances it
// is derived from never drift visibly apart.
const PRICE_REFETCH_INTERVAL = 5_000;

// A slow or hung price API must not hold the balance back for long.
const QUOTE_WAIT_LIMIT = 5_000;

const EMPTY_PRICES: TokenPriceMap = {};

interface QuoteWaitState {
  // Sources the screen has stopped waiting on: failed, paused offline or out
  // of time. Once the balance fallback shows for them, it stays.
  settled: Set<string>;
  // Wait deadlines per query key; the timer outlives a remount on purpose.
  deadlineTimers: Map<string, ReturnType<typeof setTimeout>>;
  listeners: Set<() => void>;
}

// Kept per query cache so a token-set change or a remount does not restart the wait.
const quoteWaitStateByClient = new WeakMap<QueryClient, QuoteWaitState>();

function getQuoteWaitState(queryClient: QueryClient): QuoteWaitState {
  let state = quoteWaitStateByClient.get(queryClient);
  if (!state) {
    state = { settled: new Set(), deadlineTimers: new Map(), listeners: new Set() };
    quoteWaitStateByClient.set(queryClient, state);
  }
  return state;
}

// Cache-scoped rather than component-scoped, so unmounting does not cancel it.
// A wait that was answered in time does not settle the source.
function startQuoteDeadline(
  queryClient: QueryClient,
  state: QuoteWaitState,
  sourceId: string,
  requestKey: string,
): void {
  const queryKey = ['token-prices', sourceId, requestKey];
  const timerKey = JSON.stringify(queryKey);
  if (state.deadlineTimers.has(timerKey)) return;
  const timer = setTimeout(() => {
    state.deadlineTimers.delete(timerKey);
    if (queryClient.getQueryData<SourcedPrices>(queryKey)?.sourceId === sourceId) return;
    state.settled.add(sourceId);
    state.listeners.forEach(listener => listener());
  }, QUOTE_WAIT_LIMIT);
  state.deadlineTimers.set(timerKey, timer);
}

// Quotes are per token, not per account, so the latest answer from the same
// source can stand in for a token set this observer has never fetched.
function findCachedPrices(queryClient: QueryClient, sourceId: string): SourcedPrices | undefined {
  let latest: { data: SourcedPrices; updatedAt: number } | undefined;
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ['token-prices', sourceId] })) {
    const data = query.state.data as SourcedPrices | undefined;
    if (data?.sourceId !== sourceId) continue;
    if (!latest || query.state.dataUpdatedAt > latest.updatedAt) {
      latest = { data, updatedAt: query.state.dataUpdatedAt };
    }
  }
  return latest?.data;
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
 * endpoint without necessarily changing the tokens on screen. A change to the
 * token set, or a remount (e.g. after switching accounts), is smoothed with the
 * previous or latest cached quotes from the same source; a result is only read
 * when its stamp matches the source asking for it.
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
  const queryClient = useQueryClient();
  const waitState = getQuoteWaitState(queryClient);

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

  const { data, isFetched, isError, fetchStatus, isPlaceholderData } = useQuery<SourcedPrices>({
    queryKey: ['token-prices', sourceId, requestKey],

    queryFn: async () => ({
      sourceId,
      prices: await tokenPriceService.getTokenPrices(requests),
    }),

    refetchInterval: PRICE_REFETCH_INTERVAL,
    enabled: requests.length > 0,
    placeholderData: previousData =>
      previousData?.sourceId === sourceId ? previousData : findCachedPrices(queryClient, sourceId),
  });

  const quotable
    = sourceId !== ''
      && requests.some(request => getTokenAssetBinding(request.tokenId, request.networkId) !== null);

  const isCurrentSource = data?.sourceId === sourceId;
  // A stand-in that quotes none of the requested tokens cannot decide the layout.
  const hasUsableQuotes
    = isCurrentSource
      && (!isPlaceholderData
        || requests.some(request => !!data.prices[getTokenPriceKey(request.tokenId, request.networkId)]));
  // The wait state is not React state; this re-renders once the deadline passes.
  const [, notifyExpired] = useReducer((count: number) => count + 1, 0);

  const waiting
    = quotable
      && !hasUsableQuotes
      && !isError
      && fetchStatus !== 'paused'
      && !waitState.settled.has(sourceId);

  useEffect(() => {
    waitState.listeners.add(notifyExpired);
    return (): void => {
      waitState.listeners.delete(notifyExpired);
    };
  }, [waitState]);

  // An answer does not settle the source: a later mount with no usable quotes
  // must wait again instead of flashing the balance fallback.
  const unreachable = isError || fetchStatus === 'paused';
  useEffect(() => {
    if (quotable && unreachable) {
      waitState.settled.add(sourceId);
    }
  }, [waitState, sourceId, quotable, unreachable]);

  useEffect(() => {
    if (waiting) {
      startQuoteDeadline(queryClient, waitState, sourceId, requestKey);
    }
  }, [waiting, queryClient, waitState, sourceId, requestKey]);

  return {
    tokenPrices: isCurrentSource ? data.prices : EMPTY_PRICES,
    isFetched: isFetched && isCurrentSource,
    isError,
    isAwaitingQuotes: waiting,
  };
};
