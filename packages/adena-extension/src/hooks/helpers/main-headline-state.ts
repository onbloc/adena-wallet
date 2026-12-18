export interface MainHeadlineInput {
  /** At least one row on screen has a USD value. */
  hasPortfolioValue: boolean;
  portfolioUnavailable: boolean;
  portfolioIncomplete: boolean;
  isAwaitingQuotes: boolean;
  isQuotePartial: boolean;
  isQuoteIncomplete: boolean;
  isMainBalanceLoading: boolean;
  mainBalanceUnavailable: boolean;
}

export type MainHeadlineState
  = | { mode: 'usd'; loading: boolean; unavailable: boolean }
    | { mode: 'native'; loading: boolean };

/**
 * Which headline the main screen shows, and whether it is still loading or
 * withheld. A quote wait (first answer or a partial stand-in) holds either
 * layout until its deadline; past it, an incomplete USD total reads as
 * unavailable rather than as a smaller sum.
 */
export function getMainHeadlineState(input: MainHeadlineInput): MainHeadlineState {
  if (input.hasPortfolioValue) {
    return {
      mode: 'usd',
      loading: input.portfolioIncomplete || input.isQuotePartial,
      unavailable: input.portfolioUnavailable || input.isQuoteIncomplete,
    };
  }

  const quoteWait = input.isAwaitingQuotes || input.isQuotePartial;
  return {
    mode: 'native',
    loading: input.isMainBalanceLoading || (quoteWait && !input.mainBalanceUnavailable),
  };
}
