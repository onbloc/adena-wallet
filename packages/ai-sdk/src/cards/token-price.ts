import { isLabel, parseZonedDate } from '../guards';
import { CardParser } from './parser';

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
}

const PRICE = /^\d{1,30}(?:\.\d{1,40})?$/;

export const parseTokenPrice: CardParser<TokenPriceCard> = (artifact) => {
  const {
    asset, symbol, currency, price, price_at, change_24h_percent: change, stale, provider, source_chain: sourceChain,
  } = artifact;
  const priceAt = parseZonedDate(price_at);
  if (
    !isLabel(asset) || (symbol !== null && !isLabel(symbol, 32)) || currency !== 'USD'
    || typeof price !== 'string' || !PRICE.test(price) || !/[1-9]/.test(price)
    || (price_at !== null && priceAt === null)
    || (change !== null && !(typeof change === 'number' && Number.isFinite(change)))
    || typeof stale !== 'boolean' || !isLabel(provider) || !isLabel(sourceChain)
  ) {
    return null;
  }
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
  };
};
