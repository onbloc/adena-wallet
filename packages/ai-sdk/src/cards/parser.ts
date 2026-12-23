import { JsonRecord } from '../guards';

export interface CardOwner {
  chainId: string;
  owner: string;
}

/** Picks the known fields of an artifact. Null when one is missing or invalid. */
export type CardParser<Card> = (artifact: JsonRecord, identity: CardOwner) => Card | null;
