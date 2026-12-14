import { PricePoint } from '../domain/market';

export interface SeriesHolding {
  // Held amount in whole tokens.
  quantity: number;
  // Current USD value, used as a flat contribution when the token has no price history.
  currentUsd: number;
  chart: PricePoint[];
}

// Price at `time`: the latest point at or before it, else the earliest point.
const priceAt = (chart: PricePoint[], time: number): number => {
  let price = chart[0].priceUsd;

  for (const point of chart) {
    if (point.timestamp > time) {
      break;
    }

    price = point.priceUsd;
  }

  return price;
};

// Portfolio value over time from today's holdings and each token's price history, on the union of the charts' timestamps.
// Empty when no holding has history, so nothing is drawn from current values alone.
export const buildPortfolioSeries = (holdings: SeriesHolding[]): number[] => {
  const charted = holdings
    .filter(holding => holding.chart.length >= 2)
    .map(holding => ({ ...holding, chart: [...holding.chart].sort((a, b) => a.timestamp - b.timestamp) }));

  if (charted.length === 0) {
    return [];
  }

  const flat = holdings.filter(holding => holding.chart.length < 2).reduce((sum, holding) => sum + holding.currentUsd, 0);
  const times = [...new Set(charted.flatMap(holding => holding.chart.map(point => point.timestamp)))].sort((a, b) => a - b);

  return times.map(time => charted.reduce((sum, holding) => sum + holding.quantity * priceAt(holding.chart, time), flat));
};
