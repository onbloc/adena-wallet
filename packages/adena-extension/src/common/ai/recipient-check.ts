import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { TransactionInfo } from '@types';

import { countGnotSends } from './suggestions';

export interface RecipientCheck {
  address: string;
  /** Earlier GNOT sends that were found. */
  sentCount: number;
  /** The whole history was read, so no send found means there was none. */
  complete: boolean;
  /** An earlier recipient with the same first and last characters. */
  lookAlike: string | null;
}

// The part a shortened address shows.
const edges = (address: string): string => address.slice(0, 4) + address.slice(-4);

/** What the wallet knows about each address a proposal sends to. Null history: it could not be read. */
export const checkRecipients = (
  { messages, owner }: Pick<TransactionRequest, 'messages' | 'owner'>,
  history: { transactions: TransactionInfo[]; hasMore: boolean } | null,
): RecipientCheck[] => {
  const counts = countGnotSends(history?.transactions ?? [], owner);
  // A transaction with several messages does not say who each one paid.
  const complete = history !== null && !history.hasMore
    && !history.transactions.some(({ type }) => type === 'MULTI_CONTRACT_CALL');
  const recipients = new Set(messages.flatMap(({ type, value }) =>
    type === '/bank.MsgSend' && value.to_address !== owner ? [value.to_address] : []));
  return [...recipients].map(address => ({
    address,
    sentCount: counts.get(address) ?? 0,
    complete,
    lookAlike: counts.has(address)
      ? null
      : [...counts.keys()].find(known => edges(known) === edges(address)) ?? null,
  }));
};
