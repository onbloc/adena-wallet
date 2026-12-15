import { SwapQuote, SwapToken } from '../../../src/domain/swap';
import {
  buildRouteViews,
  carriedAmountOnFocus,
  exactTypeOfSide,
  formatNetworkFee,
  formatPriceImpact,
  formatRouterFee,
  formatSlippageSetting,
  formatSwapAmount,
  formatSwapRate,
  isQuoteForRequest,
  SwapAction,
  SwapActionInput,
  swapActionState,
  swapCompletionMessage,
  SwapQuoteStatus,
} from '../../../src/presenters/swap.presenter';

const token = (id: string, symbol: string, swapPath = id, extra: Partial<SwapToken> = {}): SwapToken => ({
  id, symbol, swapPath, name: symbol, networkId: 'gnoland-1', family: 'gno', type: 'grc20', decimals: 6, isNative: false, verified: true, ...extra,
} as SwapToken);

const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
const GNS = 'gno.land/r/gnoswap/gns.GNS';
const GNOT = token('ugnot', 'GNOT', WUGNOT, { isNative: true, type: 'native', priceUsd: 0.0524 });
const GNS_TOKEN = token(GNS, 'GNS');

const ready: SwapActionInput = {
  supported: true, input: GNOT, output: GNS_TOKEN, hasAmount: true, insufficient: false, sameToken: false, quoteStatus: SwapQuoteStatus.READY, canSend: true, preparing: false,
};

describe('swapActionState', () => {
  it('names the first unmet requirement', () => {
    const label = (overrides: Partial<SwapActionInput>): string => swapActionState({ ...ready, ...overrides }).label;

    expect(label({ supported: false })).toBe('Swap unavailable');
    expect(label({ output: undefined })).toBe('Select a token');
    expect(label({ sameToken: true })).toBe('Select a different token');
    expect(label({ hasAmount: false })).toBe('Enter an amount');
    expect(label({ tooLarge: true, insufficient: true })).toBe('Amount too large');
    expect(label({ insufficient: true })).toBe('Not enough GNOT');
    expect(label({ belowMinimumLabel: '0.001 GNOT' })).toBe('Minimum 0.001 GNOT');
    expect(label({ canSend: false })).toBe('Waiting for previous swap…');
    expect(label({ quoteStatus: SwapQuoteStatus.LOADING })).toBe('Fetching quote…');
    expect(label({ quoteStatus: SwapQuoteStatus.NO_ROUTE })).toBe('Insufficient liquidity');
    expect(label({ quoteStatus: SwapQuoteStatus.ERROR })).toBe('Retry quote');
    expect(label({})).toBe('Review');
  });

  it('only enables review and retry', () => {
    expect(swapActionState(ready)).toEqual({ label: 'Review', action: SwapAction.REVIEW, disabled: false, loading: false });
    expect(swapActionState({ ...ready, preparing: true }).loading).toBe(true);
    expect(swapActionState({ ...ready, quoteStatus: SwapQuoteStatus.ERROR })).toMatchObject({ action: SwapAction.RETRY, disabled: false });
    expect(swapActionState({ ...ready, quoteStatus: SwapQuoteStatus.LOADING })).toMatchObject({ disabled: true, loading: true });
    expect(swapActionState({ ...ready, insufficient: true }).disabled).toBe(true);
  });

  it('holds review while a native Max estimate is about to replace the amount', () => {
    expect(swapActionState({ ...ready, estimatingMax: true })).toEqual({ label: 'Fetching quote…', action: SwapAction.NONE, disabled: true, loading: true });
    // Requirements the estimate cannot change still come first.
    expect(swapActionState({ ...ready, estimatingMax: true, canSend: false }).label).toBe('Waiting for previous swap…');
  });
});

describe('swap formatting', () => {
  const quote = {
    amountIn: '1000000',
    amountOut: '4151365',
    routes: [
      { percent: 50, hops: [{ tokenIn: WUGNOT, tokenOut: 'gno.land/r/x/gnomic.GNOMIC', fee: 3000 }, { tokenIn: 'gno.land/r/x/gnomic.GNOMIC', tokenOut: GNS, fee: 10000 }] },
      { percent: 50, hops: [{ tokenIn: WUGNOT, tokenOut: GNS, fee: 3000 }] },
    ],
  } as SwapQuote;

  it('formats the rate line, price impact and amounts', () => {
    expect(formatSwapRate(quote, GNOT, GNS_TOKEN)).toBe('1 GNOT = 4.15136 GNS ($0.0524)');
    expect(formatSwapRate(quote, GNS_TOKEN, GNOT)).toBe('1 GNS = 4.15136 GNOT');
    expect(formatPriceImpact(-0.302)).toBe('0.30%');
    expect(formatPriceImpact(-0.001)).toBe('<0.01%');
    expect(formatPriceImpact(null)).toBe('—');
    expect(formatSwapAmount('0.00001234567')).toBe('0.0000123456');
    expect(formatSwapAmount('1234567.891')).toBe('1,234,567');
  });

  it('labels routes with symbols and fee tiers, preferring the GRC20 symbol for wugnot', () => {
    const views = buildRouteViews(quote, [GNOT, token(WUGNOT, 'wugnot'), GNS_TOKEN]);

    expect(views.map(view => [view.share, view.steps])).toEqual([
      ['50%', [{ symbol: 'wugnot' }, { symbol: 'GNOMIC', fee: '0.3%' }, { symbol: 'GNS', fee: '1%' }]],
      ['50%', [{ symbol: 'wugnot' }, { symbol: 'GNS', fee: '0.3%' }]],
    ]);
  });

  it('labels a path with the first listed token, so the prepared on-chain symbol wins over the API list', () => {
    const fromApi = { ...GNS_TOKEN, symbol: 'USDC' };
    const views = buildRouteViews(quote, [GNS_TOKEN, GNOT, token(WUGNOT, 'wugnot'), fromApi]);

    expect(views[1].steps.map(step => step.symbol)).toEqual(['wugnot', 'GNS']);
  });
});

describe('formatNetworkFee', () => {
  const ugnot = { symbol: 'GNOT', decimals: 6 };

  it('shows the fee in USD with a floor of one cent when the fee coin has a price', () => {
    expect(formatNetworkFee('10554', ugnot, 0.0524)).toBe('<$0.01');
    expect(formatNetworkFee('1000000', ugnot, 0.0524)).toBe('$0.05');
    expect(formatNetworkFee('0', ugnot, 0.0524)).toBe('$0.00');
  });

  it('falls back to the fee coin without a price', () => {
    expect(formatNetworkFee('10554', ugnot)).toBe('0.010554 GNOT');
  });
});

describe('swap side and quote matching', () => {
  const exactOut = {
    kind: 'route', exactType: 'EXACT_OUT', requestedAmount: '4000000', amountIn: '962929', amountOut: '3999999', inputTokenId: 'ugnot', outputTokenId: GNS, routerFeeBps: 15,
  } as SwapQuote;
  const request = { exactType: 'EXACT_OUT' as const, amount: '4000000', inputTokenId: 'ugnot', outputTokenId: GNS };

  it('maps the pay card to EXACT_IN and the receive card to EXACT_OUT', () => {
    expect(exactTypeOfSide('sell')).toBe('EXACT_IN');
    expect(exactTypeOfSide('buy')).toBe('EXACT_OUT');
  });

  it('accepts only the quote for the latest side, amount and pair', () => {
    expect(isQuoteForRequest(exactOut, request)).toBe(true);
    expect(isQuoteForRequest(undefined, request)).toBe(false);
    // A late answer for the other side, an earlier amount, or a pair since switched or flipped.
    expect(isQuoteForRequest(exactOut, { ...request, exactType: 'EXACT_IN' })).toBe(false);
    expect(isQuoteForRequest(exactOut, { ...request, amount: '400000' })).toBe(false);
    expect(isQuoteForRequest(exactOut, { ...request, outputTokenId: 'gno.land/r/demo/bar.BAR' })).toBe(false);
    expect(isQuoteForRequest(exactOut, { ...request, inputTokenId: GNS, outputTokenId: 'ugnot' })).toBe(false);
    expect(isQuoteForRequest(exactOut, { ...request, inputTokenId: undefined })).toBe(false);
  });

  it('starts a newly focused card from the estimate it showed', () => {
    expect(carriedAmountOnFocus(exactOut, 'sell')).toBe('962929');
    expect(carriedAmountOnFocus(exactOut, 'buy')).toBe('3999999');
    expect(carriedAmountOnFocus(undefined, 'buy')).toBeUndefined();
  });
});

describe('swap review and settings labels', () => {
  const priced = { ...GNS_TOKEN, priceUsd: 0.5 };

  it('names the router fee in USD when the output has a price, else in the output token', () => {
    // EXACT_IN: the fee on the net output. 4,151,365 / 0.9985 - 4,151,365 = 6,236 raw GNS.
    const exactIn = { exactType: 'EXACT_IN' as const, requestedAmount: '1000000', amountOut: '4151365', routerFeeBps: 15 };

    expect(formatRouterFee(exactIn, GNS_TOKEN)).toBe('0.006236 GNS');
    expect(formatRouterFee(exactIn, priced)).toBe('<$0.01');
    // EXACT_OUT: the fee on the requested output, not the rounded dry run.
    expect(formatRouterFee({ ...exactIn, exactType: 'EXACT_OUT', requestedAmount: '400000000', amountOut: '399999999' }, priced)).toBe('$0.30');
    expect(formatRouterFee({ ...exactIn, routerFeeBps: 0 }, priced)).toBeUndefined();
  });

  it('shows Auto with its value, or the custom percent', () => {
    expect(formatSlippageSetting(null)).toBe('Auto · 0.5%');
    expect(formatSlippageSetting(1)).toBe('1%');
    expect(formatSlippageSetting(5.5)).toBe('5.5%');
  });

  it('marks the estimated side of a completed swap with ~', () => {
    expect(swapCompletionMessage({ kind: 'route', exactType: 'EXACT_IN', paid: '50 GNOT', received: '207.568 GNS' })).toBe('Swapped 50 GNOT for ~207.568 GNS.');
    expect(swapCompletionMessage({ kind: 'route', exactType: 'EXACT_OUT', paid: '0.962929 GNOT', received: '4 GNS' })).toBe('Swapped ~0.962929 GNOT for 4 GNS.');
    expect(swapCompletionMessage({ kind: 'wrap', exactType: 'EXACT_IN', paid: '1 GNOT', received: '1 wugnot' })).toBe('Wrapped 1 GNOT for 1 wugnot.');
    expect(swapCompletionMessage({ kind: 'unwrap', exactType: 'EXACT_OUT', paid: '1 wugnot', received: '1 GNOT' })).toBe('Unwrapped 1 wugnot for 1 GNOT.');
  });
});
