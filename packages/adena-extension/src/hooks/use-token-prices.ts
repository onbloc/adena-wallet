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

interface QuoteWaitState {
  // Sources the screen has stopped waiting on: answered, failed, paused
  // offline or out of time. Once the balance fallback shows, it stays.
  settled: Set<string>;
  // Wait deadlines per source; the timer outlives a remount on purpose.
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
function startQuoteDeadline(state: QuoteWaitState, sourceId: string): void {
  if (state.deadlineTimers.has(sourceId)) return;
  const timer = setTimeout(() => {
    state.settled.add(sourceId);
    state.listeners.forEach(listener => listener());
  }, QUOTE_WAIT_LIMIT);
  state.deadlineTimers.set(sourceId, timer);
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
  const waitState = getQuoteWaitState(useQueryClient());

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
  // The wait state is not React state; this re-renders once the deadline passes.
  const [, notifyExpired] = useReducer((count: number) => count + 1, 0);

  const waiting
    = quotable
      && !isCurrentSource
      && !isError
      && fetchStatus !== 'paused'
      && !waitState.settled.has(sourceId);

  useEffect(() => {
    waitState.listeners.add(notifyExpired);
    return (): void => {
      waitState.listeners.delete(notifyExpired);
    };
  }, [waitState]);

  useEffect(() => {
    if (quotable && !waiting) {
      waitState.settled.add(sourceId);
    }
  }, [waitState, sourceId, quotable, waiting]);

  useEffect(() => {
    if (waiting) {
      startQuoteDeadline(waitState, sourceId);
    }
  }, [waiting, waitState, sourceId]);

  return {
    tokenPrices: isCurrentSource ? data.prices : EMPTY_PRICES,
    isFetched: isFetched && isCurrentSource,
    isError,
    isAwaitingQuotes: waiting,
  };
};
