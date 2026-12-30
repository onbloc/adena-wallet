import { CardParser } from './parser';

const ALTERNATIVES = ['exchanges', 'deposit_address', 'capabilities'] as const;

export type Alternative = typeof ALTERNATIVES[number];

/** What can be done instead of a wallet request this product cannot do. The host words each one. */
export interface AlternativesCard {
  kind: 'alternatives';
  /** In the order to show, each once. */
  items: Alternative[];
}

export const parseAlternatives: CardParser<AlternativesCard> = ({ items: input }) => {
  if (!Array.isArray(input)) return null;
  const items = [...new Set(input)].filter((item): item is Alternative => ALTERNATIVES.includes(item as Alternative));
  return items.length > 0 ? { kind: 'alternatives', items } : null;
};
