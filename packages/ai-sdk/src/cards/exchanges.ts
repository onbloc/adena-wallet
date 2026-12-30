import { asRecord, isLabel, isStrictLine } from '../guards';
import { CardParser } from './parser';

export interface ExchangesCard {
  kind: 'exchanges';
  /** The chain whose coin is sold, which can differ from the wallet's. */
  sourceChain: string;
  /** In the order to show. Every URL is https. `pair`: what is traded there, set by the service's operator. */
  items: { name: string; url: string; pair?: string }[];
}

const MAX_ITEMS = 20;
const MAX_PAIR_LENGTH = 60;

export const httpsUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  }
  catch {
    return null;
  }
};

export const parseExchanges: CardParser<ExchangesCard> = ({ source_chain: sourceChain, items: input }) => {
  if (!isLabel(sourceChain) || !Array.isArray(input) || input.length === 0 || input.length > MAX_ITEMS) return null;
  const items: ExchangesCard['items'] = [];
  for (const item of input) {
    const { name, url: rawUrl, pair } = asRecord(item) ?? {};
    const url = httpsUrl(rawUrl);
    if (!isLabel(name) || !url) return null;
    items.push({ name, url, ...(isStrictLine(pair, MAX_PAIR_LENGTH) && { pair }) });
  }
  return { kind: 'exchanges', sourceChain, items };
};
