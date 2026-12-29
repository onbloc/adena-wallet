import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { toHexHash } from '@common/utils/hash-utils';
import { TransactionInfo } from '@types';

import type { AiActivity } from './ai-activity';
import { transferRecipient } from './signed-calls';

export interface RecipientCheck {
  address: string;
  /** Earlier GNOT sends that were found. */
  sentCount: number;
  /** The whole history was read, so no send found means there was none. */
  complete: boolean;
  /** An address from a previous transaction with the same first and last characters. */
  lookAlike: string | null;
  /** Sent to, but another address from before looks the same when shortened. */
  sharesEdges?: true;
  /** Gets a token. Token sends are not counted, so neither a count nor their absence covers them. */
  token?: true;
}

// The part a shortened address shows.
const edges = (address: string): string => address.slice(0, 4) + address.slice(-4);

export interface RecipientHistory {
  transactions: TransactionInfo[];
  /** These are all transactions the account ever made. */
  complete: boolean;
}

/**
 * Only the account's own successful GNOT sends count. Token transfers come from
 * events any realm can emit, so they could plant a look-alike address here.
 */
const countGnotSends = (
  transactions: TransactionInfo[],
  owner: string,
): { counts: Map<string, number>; counted: Set<string> } => {
  const counts = new Map<string, number>();
  const counted = new Set<string>();
  for (const { hash, type, typeName, status, amount, isTokenTransfer, originFrom, originTo } of transactions) {
    if (
      type !== 'TRANSFER' || typeName !== 'Send' || status !== 'SUCCESS' || amount.denom !== GNOT_TOKEN.denom
      || isTokenTransfer || originFrom !== owner || !originTo || originTo === owner
    ) {
      continue;
    }
    counts.set(originTo, (counts.get(originTo) ?? 0) + 1);
    counted.add(toHexHash(hash));
  }
  return { counts, counted };
};

/** What the wallet knows about each address a proposal sends to. */
export const checkRecipients = (
  { messages, owner }: Pick<TransactionRequest, 'messages' | 'owner'>,
  history: RecipientHistory,
  /** This device's records; the history shows a new transaction only later. */
  activities: readonly AiActivity[] = [],
): RecipientCheck[] => {
  const { counts, counted } = countGnotSends(history.transactions, owner);
  // A token call can succeed and move nothing: its recipient is only compared with, never known.
  const tokenNamed = new Set<string>();
  for (const { state, hash, items } of activities) {
    // A row that names no recipient, e.g. of several messages, leaves the record to count it.
    if (state !== 'confirmed' || !hash || counted.has(toHexHash(hash))) continue;
    for (const item of items) {
      if (item.kind === 'send' && item.to !== owner && /(^|,)[1-9]\d*ugnot(,|$)/.test(item.amount)) {
        counts.set(item.to, (counts.get(item.to) ?? 0) + 1);
      }
      else if (item.kind === 'call' && item.to && item.to !== owner) {
        tokenNamed.add(item.to);
      }
    }
  }
  // A transaction with several messages does not say who each one paid.
  const complete = history.complete
    && !history.transactions.some(({ type }) => type === 'MULTI_CONTRACT_CALL');
  const compared = new Set([...counts.keys(), ...tokenNamed]);
  const tokenRecipients = new Set(messages.map(transferRecipient));
  const recipients = new Set(messages.flatMap((message) => {
    const to = message.type === '/bank.MsgSend' ? message.value.to_address : transferRecipient(message);
    return to !== null && to !== owner ? [to] : [];
  }));
  return [...recipients].map((address) => {
    const sentCount = counts.get(address) ?? 0;
    const alike = [...compared].find(other => other !== address && edges(other) === edges(address));
    return {
      address,
      sentCount,
      complete,
      lookAlike: sentCount > 0 ? null : alike ?? null,
      ...(sentCount > 0 && alike ? { sharesEdges: true as const } : {}),
      ...(tokenRecipients.has(address) ? { token: true as const } : {}),
    };
  });
};
