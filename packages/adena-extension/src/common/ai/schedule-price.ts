import type { ScheduleTrigger } from '@adena-wallet/ai-sdk';
import CHAINS from '@resources/chains/chains.json';
import BigNumber from 'bignumber.js';

export const PRICED_CHAIN_ID = 'gnoland-1';
/** The market prices are those of mainnet, whatever network the schedule is on. */
const PRICES_URL = `${CHAINS.find(({ chainId }) => chainId === PRICED_CHAIN_ID)?.apiUrl}/v1/prices`;
const TIMEOUT_MS = 10_000;
const MAX_AGE_MS = 10 * 60_000;

type PriceItem = Partial<Record<'assetId' | 'provider' | 'quoteCurrency' | 'status' | 'priceAt' | 'price', unknown>>;

export const fetchPrices = async (): Promise<PriceItem[]> => {
  const response = await fetch(PRICES_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The price feed answered ${response.status}`);
  const body = await response.json() as { data?: { items?: unknown } };
  if (!Array.isArray(body.data?.items)) throw new Error('The price feed gave no prices');
  return body.data.items as PriceItem[];
};

/** A current price of exactly this asset and provider, or null. Never an old one. */
export const findPrice = (items: PriceItem[], asset: string, provider: string, now: number): string | null => {
  const item = items.find(({ assetId, provider: source }) =>
    assetId === asset && typeof source === 'string' && source.toLowerCase() === provider.toLowerCase());
  if (item?.status !== 'fresh' || item.quoteCurrency !== 'USD' || typeof item.price !== 'string') return null;
  const age = now - Date.parse(String(item.priceAt));
  const price = BigNumber(item.price);
  return Math.abs(age) <= MAX_AGE_MS && price.isFinite() && price.isGreaterThan(0) ? item.price : null;
};

export const isPriceMet = (
  { direction, usd }: Pick<Extract<ScheduleTrigger, { kind: 'price' }>, 'direction' | 'usd'>,
  price: string,
): boolean =>
  direction === 'at_or_above'
    ? BigNumber(price).isGreaterThanOrEqualTo(usd)
    : BigNumber(price).isLessThanOrEqualTo(usd);
