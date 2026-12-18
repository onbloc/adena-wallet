import { getMainHeadlineState, MainHeadlineInput } from './main-headline-state';

const SETTLED: MainHeadlineInput = {
  hasPortfolioValue: true,
  portfolioUnavailable: false,
  portfolioIncomplete: false,
  isAwaitingQuotes: false,
  isQuotePartial: false,
  isQuoteIncomplete: false,
  isMainBalanceLoading: false,
  mainBalanceUnavailable: false,
};

describe('getMainHeadlineState', () => {
  it('shows a settled USD total', () => {
    expect(getMainHeadlineState(SETTLED)).toEqual({ mode: 'usd', loading: false, unavailable: false });
  });

  describe('USD total from a partial stand-in', () => {
    it('loads while the wait is within its deadline', () => {
      const state = getMainHeadlineState({ ...SETTLED, isQuotePartial: true, isQuoteIncomplete: true });
      expect(state).toEqual({ mode: 'usd', loading: true, unavailable: true });
    });

    it('is withheld, not summed, once the deadline passes before the answer', () => {
      const state = getMainHeadlineState({ ...SETTLED, isQuotePartial: false, isQuoteIncomplete: true });
      expect(state).toEqual({ mode: 'usd', loading: false, unavailable: true });
    });

    it('shows the total once the current query answers', () => {
      expect(getMainHeadlineState({ ...SETTLED })).toMatchObject({ loading: false, unavailable: false });
    });
  });

  describe('native headline', () => {
    const NATIVE: MainHeadlineInput = { ...SETTLED, hasPortfolioValue: false };

    it('shows the balance when nothing is quoted or awaited', () => {
      expect(getMainHeadlineState(NATIVE)).toEqual({ mode: 'native', loading: false });
    });

    it('loads while the first quotes are awaited', () => {
      expect(getMainHeadlineState({ ...NATIVE, isAwaitingQuotes: true })).toMatchObject({ loading: true });
    });

    // A stand-in quoting only ATONE, with GNOT's balance in before ATONE's:
    // nothing on screen has a USD value yet, but the layout is still undecided.
    it('loads while a partial stand-in is within its deadline', () => {
      const state = getMainHeadlineState({ ...NATIVE, isQuotePartial: true, isQuoteIncomplete: true });
      expect(state).toEqual({ mode: 'native', loading: true });
    });

    it('falls back to the balance once the partial wait passes its deadline', () => {
      const state = getMainHeadlineState({ ...NATIVE, isQuotePartial: false, isQuoteIncomplete: true });
      expect(state).toEqual({ mode: 'native', loading: false });
    });

    it('shows an unavailable balance instead of waiting on quotes', () => {
      const state = getMainHeadlineState({
        ...NATIVE,
        isQuotePartial: true,
        mainBalanceUnavailable: true,
      });
      expect(state).toEqual({ mode: 'native', loading: false });
    });

    it('loads while the balance itself has not arrived', () => {
      expect(getMainHeadlineState({ ...NATIVE, isMainBalanceLoading: true })).toMatchObject({ loading: true });
    });
  });
});
