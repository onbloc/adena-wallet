import { asRecord, isLabel } from '../guards';
import { CardParser } from './parser';

export interface RealmsCard {
  kind: 'realms';
  /** Realms the chain has. A null `app` only means that no app is registered for the path. */
  items: { path: string; app: string | null }[];
  /** Requested paths the chain does not have. Never link them. */
  notFound: string[];
}

const REALM_PATH = /^gno\.land\/r(?:\/[a-zA-Z0-9_-]+)+$/;
const MAX_ITEMS = 20;

export const parseRealms: CardParser<RealmsCard> = ({ items: input, not_found: notFound }) => {
  if (!Array.isArray(input) || !Array.isArray(notFound) || !notFound.every(path => isLabel(path))) return null;
  const count = input.length + notFound.length;
  if (count === 0 || count > MAX_ITEMS) return null;
  const items: RealmsCard['items'] = [];
  for (const item of input) {
    const { path, app } = asRecord(item) ?? {};
    if (!isLabel(path) || !REALM_PATH.test(path) || (app !== null && !isLabel(app))) return null;
    items.push({ path, app });
  }
  return { kind: 'realms', items, notFound };
};
