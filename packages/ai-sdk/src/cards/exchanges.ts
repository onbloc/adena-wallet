import { asRecord, isLabel } from '../guards';
import { CardParser } from './parser';

export interface ExchangesCard {
  kind: 'exchanges';
  /** The chain whose coin is sold, which can differ from the wallet's. */
  sourceChain: string;
  /** In the order to show. Every URL is https. */
  items: { name: string; url: string }[];
}

const MAX_ITEMS = 20;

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
    const name = asRecord(item)?.name;
    const url = httpsUrl(asRecord(item)?.url);
    if (!isLabel(name) || !url) return null;
    items.push({ name, url });
  }
  return { kind: 'exchanges', sourceChain, items };
};
