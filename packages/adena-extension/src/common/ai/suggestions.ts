import { formatChangeRate } from '@common/utils/price-utils';
import { TransactionInfo } from '@types';

export const GNOSWAP_REALM_PREFIX = 'gno.land/r/gnoswap/';
export const SWAP_GNOT_MESSAGE = 'Swap GNOT on GnoSwap';
const NATIVE_DENOM = 'ugnot';

const GNOT_SYMBOL = 'GNOT';
const FREQUENT_CALLS = 3;
const FREQUENT_DAYS = 30;

export type AiDepositChain = 'gno' | 'atomone';

/** A click sends `message` as it is; a deposit is answered by the wallet itself. */
export type AiSuggestion
  = | { kind: 'send' | 'swap' | 'price'; title: string; description: string; message: string }
    | { kind: 'deposit'; title: string; description: string; chain: AiDepositChain; symbols: string[] };

export interface SuggestionInput {
  owner: string;
  transactions: TransactionInfo[];
  /** More history exists than was loaded, so counts are incomplete. */
  hasMore: boolean;
  /** Rendered GNOT balance; null while unknown. */
  gnotBalance: string | null;
  gnotChange24h: number | null;
  /** Shown tokens with a confirmed zero balance. */
  emptyTokens: { symbol: string; chain: AiDepositChain }[];
  now: number;
}

export const shortenAddress = (address: string): string => `${address.slice(0, 4)}...${address.slice(-4)}`;

/**
 * Only the account's own successful GNOT sends count. Token transfers come from
 * events any realm can emit, so they could plant a look-alike address here.
 */
export const countGnotSends = (transactions: TransactionInfo[], owner: string): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const { type, typeName, status, amount, originFrom, originTo } of transactions) {
    if (
      type !== 'TRANSFER' || typeName !== 'Send' || status !== 'SUCCESS' || amount.denom !== NATIVE_DENOM
      // A token transfer without a readable amount falls back to this denom.
      || !Number(amount.value)
      || originFrom !== owner || !originTo || originTo === owner
    ) {
      continue;
    }
    counts.set(originTo, (counts.get(originTo) ?? 0) + 1);
  }
  return counts;
};

const frequentRecipient = (
  transactions: TransactionInfo[],
  owner: string,
): { address: string; count: number } | null => {
  const [top] = [...countGnotSends(transactions, owner)].sort(([, a], [, b]) => b - a);
  return top && top[1] > 1 ? { address: top[0], count: top[1] } : null;
};

/** Built from data the wallet already shows; nothing is sent to the AI service. */
export const makeSuggestions = (input: SuggestionInput): AiSuggestion[] => {
  const { owner, transactions, hasMore, gnotBalance, gnotChange24h, emptyTokens, now } = input;
  const suggestions: AiSuggestion[] = [];

  const isEmpty = gnotBalance === '0';
  if (isEmpty) {
    suggestions.push({
      kind: 'deposit',
      title: `Deposit ${GNOT_SYMBOL} to get started`,
      description: 'Show your address and QR in chat',
      chain: 'gno',
      symbols: [GNOT_SYMBOL],
    });
  }

  const recipient = frequentRecipient(transactions, owner);
  if (recipient && !isEmpty) {
    const sent = `sent ${recipient.count} times${hasMore ? ' recently' : ''}`;
    suggestions.push({
      kind: 'send',
      title: `Send GNOT to ${shortenAddress(recipient.address)}`,
      description: gnotBalance === null ? `You ${sent}` : `You have ${gnotBalance} GNOT · ${sent}`,
      message: `Send GNOT to ${recipient.address}`,
    });
  }

  // No number is shown: for a transaction with several calls only one realm is known.
  const since = now - FREQUENT_DAYS * 24 * 60 * 60 * 1_000;
  const gnoswapUses = transactions.filter(({ status, packagePath, date }) =>
    status === 'SUCCESS' && packagePath?.startsWith(GNOSWAP_REALM_PREFIX) && new Date(date).getTime() >= since,
  ).length;
  if (gnoswapUses >= FREQUENT_CALLS && !isEmpty) {
    suggestions.push({
      kind: 'swap',
      title: 'Swap GNOT on GnoSwap',
      description: 'You use GnoSwap often',
      message: SWAP_GNOT_MESSAGE,
    });
  }

  if (gnotChange24h !== null) {
    const rate = formatChangeRate(gnotChange24h);
    const isFlat = /^[+-]?0(\.0+)?%$/.test(rate);
    const direction = isFlat ? null : gnotChange24h > 0 ? 'up' : 'down';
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

  // One address per chain, so one card covers the tokens of a single chain.
  const others = emptyTokens.filter(({ symbol }) => symbol !== GNOT_SYMBOL || !isEmpty);
  if (others.length > 0) {
    const { chain } = others[0];
    const symbols = others.filter(token => token.chain === chain).map(({ symbol }) => symbol);
    const names = symbols.length > 2
      ? `${symbols[0]} and ${symbols.length - 1} more tokens`
      : symbols.join(' and ');
    suggestions.push({
      kind: 'deposit',
      title: `${names} ${symbols.length === 1 ? 'is' : 'are'} empty`,
      description: 'Show a deposit address in chat',
      chain,
      symbols,
    });
  }
  return suggestions;
};
