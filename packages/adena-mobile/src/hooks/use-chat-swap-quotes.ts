import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { ChatMessageView, ChatSwapQuoteView } from '../components/view-models';
import { useContainer } from '../di/container-provider';
import { Network } from '../domain/network';
import { MAX_INT64, SwapType } from '../domain/swap';
import { displayAmount, formatPriceImpact, formatSwapAmount, formatSwapRate, isHighPriceImpact } from '../presenters/swap.presenter';
import { queryKeys } from '../queries/query-keys';
import { isPositiveAmount, toBaseUnit } from '../utils/amount';

// The same freshness as the swap screen, which shares these cache entries.
const TOKENS_STALE_MS = 5 * 60_000;
const QUOTE_STALE_MS = 15_000;

const UNAVAILABLE: ChatSwapQuoteView = { status: 'unavailable', rows: [] };

// The estimate for each swap the assistant handed over with an amount: the swap screen's own quote for the amount
// sold, shown on the card before the screen opens. Signing and confirming stay on the screen.
export const useChatSwapQuotes = (network: Network, messages: ChatMessageView[]): Record<string, ChatSwapQuoteView> => {
  const { swapService } = useContainer();
  const asked = useMemo(
    () => messages.flatMap(message => (message.swap?.inputTokenId && message.swap.outputTokenId && message.swap.amount
      ? [{ id: message.id, inputTokenId: message.swap.inputTokenId, outputTokenId: message.swap.outputTokenId, amount: message.swap.amount }]
      : [])),
    [messages],
  );
  const tokensQuery = useQuery({
    queryKey: queryKeys.swapTokens(network.id),
    queryFn: () => swapService.getTokens(network),
    enabled: asked.length > 0 && swapService.isSupported(network),
    staleTime: TOKENS_STALE_MS,
  });
  const tokens = tokensQuery.data;
  const requests = useMemo(() => asked.map((item) => {
    const input = tokens?.find(token => token.id === item.inputTokenId);
    const output = tokens?.find(token => token.id === item.outputTokenId);
    const raw = input && isPositiveAmount(item.amount) ? toBaseUnit(item.amount, input.decimals) : '0';

    return { ...item, input, output, raw, valid: Boolean(input && output && raw !== '0' && BigInt(raw) <= MAX_INT64) };
  }), [asked, tokens]);
  const quotes = useQueries({
    queries: requests.map(request => ({
      queryKey: queryKeys.swapQuote(network.id, request.inputTokenId, request.outputTokenId, `${SwapType.EXACT_IN}:${request.raw}`),
      queryFn: () => swapService.getQuote({ network, input: request.input!, output: request.output!, exactType: SwapType.EXACT_IN, amount: request.raw }),
      enabled: request.valid,
      staleTime: QUOTE_STALE_MS,
      retry: false,
    })),
  });

  return useMemo(() => Object.fromEntries(requests.map((request, index) => {
    const { data: quote, isError } = quotes[index];
    const { input, output } = request;

    if (quote && input && output) {
      const rate = formatSwapRate(quote, input, output);
      const rows = [
        { label: 'You receive', value: `≈ ${formatSwapAmount(displayAmount(quote.amountOut, output.decimals))} ${output.symbol}` },
        ...(rate ? [{ label: 'Rate', value: rate }] : []),
        { label: 'Price impact', value: formatPriceImpact(quote.priceImpactPercent) },
      ];

      return [request.id, { status: 'ready', rows, warning: isHighPriceImpact(quote.priceImpactPercent) ? 'High price impact. Check the quote on the swap screen.' : undefined } satisfies ChatSwapQuoteView];
    }

    const failed = isError || tokensQuery.isError || (tokens !== undefined && !request.valid);

    return [request.id, failed ? UNAVAILABLE : { status: 'loading', rows: [] } satisfies ChatSwapQuoteView];
  })), [requests, quotes, tokens, tokensQuery.isError]);
};
