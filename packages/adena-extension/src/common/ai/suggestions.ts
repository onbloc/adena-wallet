import { formatChangeRate } from '@common/utils/price-utils';
import { TransactionInfo } from '@types';

export const GNOSWAP_REALM_PREFIX = 'gno.land/r/gnoswap/';
const NATIVE_DENOM = 'ugnot';

export type AiSuggestion
  = | { kind: 'send'; title: string; description: string; prompt: string }
    | { kind: 'swap'; title: string; description: string; prompt: string }
    | { kind: 'price'; title: string; description: string; message: string }
    | { kind: 'deposit'; title: string; description: string };

export interface SuggestionInput {
  owner: string;
  transactions: TransactionInfo[];
  /** More history exists than was loaded, so counts are incomplete. */
  hasMore: boolean;
  /** Rendered GNOT balance; null while unknown. */
  gnotBalance: string | null;
  gnotChange24h: number | null;
  /** Symbols of shown tokens with a confirmed zero balance. */
  emptySymbols: string[];
}

const shorten = (address: string): string => `${address.slice(0, 4)}...${address.slice(-4)}`;

const times = (count: number): string => (count === 1 ? 'once' : `${count} times`);

/**
 * Only the account's own successful GNOT sends count. Token transfers come from
 * events any realm can emit, so they could plant a look-alike address here.
 */
const frequentRecipient = (
  transactions: TransactionInfo[],
  owner: string,
): { address: string; count: number } | null => {
  const counts = new Map<string, number>();
  for (const { type, typeName, status, amount, originFrom, originTo } of transactions) {
    if (
      type !== 'TRANSFER' || typeName !== 'Send' || status !== 'SUCCESS' || amount.denom !== NATIVE_DENOM
      || originFrom !== owner || !originTo || originTo === owner
    ) {
      continue;
    }
    counts.set(originTo, (counts.get(originTo) ?? 0) + 1);
  }
  const [top] = [...counts].sort(([, a], [, b]) => b - a);
  return top && top[1] > 1 ? { address: top[0], count: top[1] } : null;
};

/** Built from data the wallet already shows; nothing is sent to the AI service. */
export const makeSuggestions = (input: SuggestionInput): AiSuggestion[] => {
  const { owner, transactions, hasMore, gnotBalance, gnotChange24h, emptySymbols } = input;
  const suggestions: AiSuggestion[] = [];
  const countText = (count: number, verb: string): string =>
    hasMore ? `${verb} ${times(count)} recently` : `${verb} ${times(count)}`;

  const recipient = frequentRecipient(transactions, owner);
  if (recipient) {
    const sent = countText(recipient.count, 'sent');
    suggestions.push({
      kind: 'send',
      title: `Send GNOT to ${shorten(recipient.address)}`,
      description: gnotBalance === null ? `You ${sent}` : `You have ${gnotBalance} GNOT · ${sent}`,
      prompt: `Send GNOT to ${recipient.address}: `,
    });
  }

  const swaps = transactions.filter(
    ({ status, packagePath }) => status === 'SUCCESS' && packagePath?.startsWith(GNOSWAP_REALM_PREFIX),
  ).length;
  if (swaps > 0) {
    suggestions.push({
      kind: 'swap',
      title: 'Swap GNOT on GnoSwap',
      description: countText(swaps, 'You used GnoSwap'),
      prompt: 'Swap GNOT on GnoSwap for ',
    });
  }

  if (gnotChange24h !== null) {
    const rate = formatChangeRate(gnotChange24h);
    const direction = gnotChange24h > 0 ? 'up' : gnotChange24h < 0 ? 'down' : null;
    const title = direction
      ? `GNOT is ${direction} ${rate.replace(/^[+-]/, '')} today`
      : 'GNOT is flat today';
    suggestions.push({
      kind: 'price',
      title,
      description: 'See the price and what you can do',
      message: `${title}. Check the price?`,
    });
  }

  if (emptySymbols.length > 0) {
    const names = emptySymbols.length > 2
      ? `${emptySymbols[0]} and ${emptySymbols.length - 1} more tokens`
      : emptySymbols.join(' and ');
    suggestions.push({
      kind: 'deposit',
      title: `${names} ${emptySymbols.length === 1 ? 'is' : 'are'} empty`,
      description: 'Show a deposit address',
    });
  }
  return suggestions;
};
