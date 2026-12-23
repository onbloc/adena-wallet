import { buildPortfolioSeries } from '../../../src/presenters/portfolio.presenter';

const CANDLE = 900_000;

describe('buildPortfolioSeries', () => {
  it('sums quantity × price on the union of the charts’ timestamps, carrying each price forward', () => {
    const series = buildPortfolioSeries([
      { quantity: 2, currentUsd: 6, chart: [{ timestamp: 10, priceUsd: 1 }, { timestamp: 30, priceUsd: 3 }] },
      { quantity: 1, currentUsd: 5, chart: [{ timestamp: 20, priceUsd: 4 }, { timestamp: 30, priceUsd: 5 }] },
    ], 10);

    // t=10: 2×1 + 1×4 (earliest point fills in before the second chart starts); t=20: 2×1 + 4; t=30: 2×3 + 5.
    expect(series).toEqual([6, 6, 11]);
  });

  it('sorts unsorted charts and adds holdings without history as a flat amount', () => {
    const series = buildPortfolioSeries([
      { quantity: 1, currentUsd: 2, chart: [{ timestamp: 2, priceUsd: 2 }, { timestamp: 1, priceUsd: 1 }] },
      { quantity: 10, currentUsd: 100, chart: [] },
      { quantity: 10, currentUsd: 50, chart: [{ timestamp: 1, priceUsd: 7 }] },
    ], 1);

    expect(series).toEqual([151, 152]);
  });

  it('is empty when no holding has a usable history', () => {
    expect(buildPortfolioSeries([], CANDLE)).toEqual([]);
    expect(buildPortfolioSeries([{ quantity: 1, currentUsd: 1, chart: [{ timestamp: 1, priceUsd: 1 }] }], CANDLE)).toEqual([]);
  });

  it('puts each chart’s forming candle, clipped to its own fetch time, on the common candle end', () => {
    // Two offsetting moves in the forming candle (900k–1,800k), fetched 50 s apart.
    const series = buildPortfolioSeries([
      { quantity: 1, currentUsd: 2, chart: [{ timestamp: 0, priceUsd: 1 }, { timestamp: CANDLE, priceUsd: 1 }, { timestamp: 1_000_000, priceUsd: 2 }] },
      { quantity: 1, currentUsd: 0, chart: [{ timestamp: 0, priceUsd: 1 }, { timestamp: CANDLE, priceUsd: 1 }, { timestamp: 1_050_000, priceUsd: 0 }] },
    ], CANDLE);

    // Without alignment the union has a step at 1,000,000 where only the first move shows: [2, 2, 3, 2].
    expect(series).toEqual([2, 2, 2]);
  });

  it('carries a chart fetched before a candle boundary into the next candle of a later fetch', () => {
    const series = buildPortfolioSeries([
      // Fetched at 1,700,000: its forming candle ends at 1,800,000.
      { quantity: 1, currentUsd: 3, chart: [{ timestamp: 0, priceUsd: 1 }, { timestamp: CANDLE, priceUsd: 2 }, { timestamp: 1_700_000, priceUsd: 3 }] },
      // Fetched at 1,850,000: the 900k–1,800k candle closed and a new one is forming.
      { quantity: 1, currentUsd: 5, chart: [{ timestamp: 0, priceUsd: 1 }, { timestamp: CANDLE, priceUsd: 2 }, { timestamp: 2 * CANDLE, priceUsd: 4 }, { timestamp: 1_850_000, priceUsd: 5 }] },
    ], CANDLE);

    expect(series).toEqual([2, 4, 7, 8]);
  });
});
