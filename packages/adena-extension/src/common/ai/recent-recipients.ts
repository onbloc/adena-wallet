import { addressValidationCheck } from '@common/utils/client-utils';
import { toHexHash } from '@common/utils/hash-utils';
import { TransactionInfo } from '@types';
import dayjs from 'dayjs';

import type { AiActivity } from './ai-activity';
import { checkRecipients, RecipientHistory } from './recipient-check';

/** An address this account has sent GNOT to. */
export interface RecentRecipient {
  address: string;
  count: number;
  /** Of the latest send. The history of some networks gives only its block. */
  lastAt: number | null;
  height: number | null;
}

const sendsTo = (owner: string, addresses: string[]): Parameters<typeof checkRecipients>[0] => ({
  owner,
  messages: addresses.map(to => ({ type: '/bank.MsgSend', value: { from_address: owner, to_address: to, amount: '' } })),
});

// Higher is later. A send without a block is one the history does not hold yet.
const recency = ({ height, lastAt }: RecentRecipient): number => height ?? lastAt ?? 0;

/**
 * Who the account sent to, the most often first. What counts as a send is what the check
 * of a recipient counts, so a candidate is never one that is then called new.
 */
export const recentRecipients = (
  owner: string,
  history: RecipientHistory,
  activities: readonly AiActivity[] = [],
): RecentRecipient[] => {
  const listed = new Set(history.transactions.map(({ hash }) => toHexHash(hash)));
  const unlisted = activities.filter(({ hash }) => hash && !listed.has(toHexHash(hash)));
  const addresses = new Set([
    ...history.transactions.map(({ originTo }) => originTo ?? ''),
    ...activities.flatMap(({ items }) => items.map(item => (item.kind === 'send' ? item.to : ''))),
  ].filter(address => address !== owner && address.startsWith('g1') && addressValidationCheck(address)));
  if (addresses.size === 0) return [];

  const counts = (address: string, transactions: TransactionInfo[], records: readonly AiActivity[]): boolean =>
    checkRecipients(sendsTo(owner, [address]), { transactions, complete: false }, records)[0].sentCount > 0;
  const lastSend = (address: string): Pick<RecentRecipient, 'lastAt' | 'height'> => {
    const newer = unlisted.filter(record => counts(address, [], [record]));
    if (newer.length > 0) return { lastAt: Math.max(...newer.map(({ createdAt }) => createdAt)), height: null };
    const [latest] = history.transactions
      .filter(transaction => transaction.originTo === address && counts(address, [transaction], []))
      .map(({ date, height }) => ({ lastAt: date ? dayjs(date).valueOf() : null, height: height ?? null }))
      .sort((a, b) => (b.height ?? b.lastAt ?? 0) - (a.height ?? a.lastAt ?? 0));
    return latest ?? { lastAt: null, height: null };
  };

  return checkRecipients(sendsTo(owner, [...addresses]), history, activities)
    .filter(({ sentCount }) => sentCount > 0)
    .map(({ address, sentCount }) => ({ address, count: sentCount, ...lastSend(address) }))
    .sort(compareRecipients);
};

/** The more often sent to first, then the later one. */
export const compareRecipients = (a: RecentRecipient, b: RecentRecipient): number =>
  b.count - a.count || recency(b) - recency(a);
