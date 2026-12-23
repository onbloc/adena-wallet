import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { toHexHash } from '@common/utils/hash-utils';
import { TransactionInfo } from '@types';

import type { AiActivity } from './ai-activity';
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

export interface RecipientHistory {
  transactions: TransactionInfo[];
  /** These are all transactions the account ever made. */
  complete: boolean;
}

/** What the wallet knows about each address a proposal sends to. */
export const checkRecipients = (
  { messages, owner }: Pick<TransactionRequest, 'messages' | 'owner'>,
  history: RecipientHistory,
  /** This device's records; the history shows a new transaction only later. */
  activities: readonly AiActivity[] = [],
): RecipientCheck[] => {
  const counts = countGnotSends(history.transactions, owner);
  const listed = new Set(history.transactions.map(({ hash }) => toHexHash(hash)));
  for (const { state, hash, items } of activities) {
    if (state !== 'confirmed' || !hash || listed.has(toHexHash(hash))) continue;
    for (const item of items) {
      if (item.kind === 'send' && /(^|,)[1-9]\d*ugnot(,|$)/.test(item.amount)) counts.set(item.to, (counts.get(item.to) ?? 0) + 1);
    }
  }
  // A transaction with several messages does not say who each one paid.
  const complete = history.complete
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
