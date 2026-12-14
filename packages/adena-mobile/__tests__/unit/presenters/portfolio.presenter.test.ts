import { buildPortfolioSeries } from '../../../src/presenters/portfolio.presenter';

describe('buildPortfolioSeries', () => {
  it('sums quantity × price on the union of the charts’ timestamps, carrying each price forward', () => {
    const series = buildPortfolioSeries([
      { quantity: 2, currentUsd: 6, chart: [{ timestamp: 10, priceUsd: 1 }, { timestamp: 30, priceUsd: 3 }] },
      { quantity: 1, currentUsd: 5, chart: [{ timestamp: 20, priceUsd: 4 }, { timestamp: 30, priceUsd: 5 }] },
    ]);

    // t=10: 2×1 + 1×4 (earliest point fills in before the second chart starts); t=20: 2×1 + 4; t=30: 2×3 + 5.
    expect(series).toEqual([6, 6, 11]);
  });

  it('sorts unsorted charts and adds holdings without history as a flat amount', () => {
    const series = buildPortfolioSeries([
      { quantity: 1, currentUsd: 2, chart: [{ timestamp: 2, priceUsd: 2 }, { timestamp: 1, priceUsd: 1 }] },
      { quantity: 10, currentUsd: 100, chart: [] },
      { quantity: 10, currentUsd: 50, chart: [{ timestamp: 1, priceUsd: 7 }] },
    ]);

    expect(series).toEqual([151, 152]);
  });

  it('is empty when no holding has a usable history', () => {
    expect(buildPortfolioSeries([])).toEqual([]);
    expect(buildPortfolioSeries([{ quantity: 1, currentUsd: 1, chart: [{ timestamp: 1, priceUsd: 1 }] }])).toEqual([]);
  });
});
