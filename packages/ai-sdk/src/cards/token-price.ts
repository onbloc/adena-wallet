import { asRecord, isLabel, isPositiveInteger, parseZonedDate } from '../guards';
import { isLine } from './input-request';
import { CardParser } from './parser';

export interface TokenPriceHistory {
  /** The span the points cover. */
  days: number;
  source: string;
  /** Oldest first; `at` is Unix time in milliseconds. */
  points: { at: number; price: string }[];
}

export interface TokenPriceCard {
  kind: 'token_price';
  /** `gno-land` for native GNOT, otherwise the token key. */
  asset: string;
  symbol: string | null;
  currency: 'USD';
  /** A decimal string. */
  price: string;
  /** Unix time in milliseconds. */
  priceAt: number | null;
  change24hPercent: number | null;
  /** The price is old or its time is unknown. */
  stale: boolean;
  provider: string;
  /** The chain the price is from, which can differ from the wallet's. */
  sourceChain: string;
  history?: TokenPriceHistory;
}

const PRICE = /^\d{1,30}(?:\.\d{1,40})?$/;
const MAX_POINTS = 60;

const isPrice = (value: unknown): value is string =>
  typeof value === 'string' && PRICE.test(value) && /[1-9]/.test(value);

const parseHistory = (input: unknown): TokenPriceHistory | null => {
  const { days, source, points: rawPoints } = asRecord(input) ?? {};
  if (!isPositiveInteger(days) || !isLine(source) || !Array.isArray(rawPoints)) return null;
  if (rawPoints.length < 2 || rawPoints.length > MAX_POINTS) return null;
  const points: TokenPriceHistory['points'] = [];
  for (const point of rawPoints) {
    const { at, price } = asRecord(point) ?? {};
    const time = parseZonedDate(at);
    if (time === null || !isPrice(price) || time < (points[points.length - 1]?.at ?? time)) return null;
    points.push({ at: time, price });
  }
  return { days, source, points };
};

export const parseTokenPrice: CardParser<TokenPriceCard> = (artifact) => {
  const {
    asset, symbol, currency, price, price_at, change_24h_percent: change, stale, provider, source_chain: sourceChain,
  } = artifact;
  const priceAt = parseZonedDate(price_at);
  if (
    !isLabel(asset) || (symbol !== null && !isLabel(symbol, 32)) || currency !== 'USD'
    || !isPrice(price)
    || (price_at !== null && priceAt === null)
    || (change !== null && !(typeof change === 'number' && Number.isFinite(change)))
    || typeof stale !== 'boolean' || !isLabel(provider) || !isLabel(sourceChain)
  ) {
    return null;
  }
  const history = parseHistory(artifact.history);
  return {
    kind: 'token_price',
    asset,
    symbol,
    currency,
    price,
    priceAt,
    change24hPercent: change,
    stale,
    provider,
    sourceChain,
    ...(history && { history }),
  };
};
