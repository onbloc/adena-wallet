import type { PromptSuggestion } from '@adena-wallet/ai-sdk';

export const SWAP_GNOT_MESSAGE = 'Swap GNOT on GnoSwap';
export const BUY_GNOT_MESSAGE = 'Where can I buy GNOT?';
export const SEND_GNOT_MESSAGE = 'Send GNOT';
export const CAPABILITIES_MESSAGE = 'What can Adena AI do?';

const GNOT_SYMBOL = 'GNOT';
const DEPOSIT_KINDS = ['deposit', 'deposit_fees'];
const PRICE_KIND = 'gnot_price';

export type AiDepositChain = 'gno' | 'atomone';

interface AiSuggestionCard {
  title: string;
  description: string;
  /** Named by the service; unknown names get the default look. */
  icon: string;
}

/** The wallet answers a deposit by itself. A click on any other card sends `prompt` as it is. */
export type AiSuggestion = AiSuggestionCard & (
  | { kind: 'prompt'; prompt: string; showPrice: boolean }
  | { kind: 'deposit'; chain: AiDepositChain; symbols: string[] }
);

export interface SuggestionInput {
  /** The service's cards; undefined before sign-in, while loading and after a failure. */
  items: PromptSuggestion[] | undefined;
  /** Whether GNOT has a confirmed zero balance. */
  needsGnot: boolean;
  /** Other shown tokens with a confirmed zero balance. */
  emptyTokens: { symbol: string; chain: AiDepositChain }[];
  /** Whether a request can be sent now. */
  canChat: boolean;
  max: number;
}

const fromService = ({ kind, icon, title, reason, prompt }: PromptSuggestion): AiSuggestion => ({
  icon,
  title,
  description: reason,
  ...(DEPOSIT_KINDS.includes(kind)
    ? { kind: 'deposit', chain: 'gno', symbols: [GNOT_SYMBOL] }
    : { kind: 'prompt', prompt, showPrice: kind === PRICE_KIND }),
});

/** One address per chain, so one card covers the tokens of a single chain. */
const emptyTokensCard = (chain: AiDepositChain, emptyTokens: SuggestionInput['emptyTokens']): AiSuggestion[] => {
  const symbols = emptyTokens.filter(token => token.chain === chain).map(({ symbol }) => symbol);
  if (symbols.length === 0) return [];
  const names = symbols.length > 2
    ? `${symbols[0]} and ${symbols.length - 1} more tokens`
    : symbols.join(' and ');
  return [{
    kind: 'deposit',
    icon: 'deposit',
    title: `${names} ${symbols.length === 1 ? 'is' : 'are'} empty`,
    description: 'Show a deposit address in chat',
    chain,
    symbols,
  }];
};

/** The service's cards, or the wallet's own deposit cards without them. */
export const makeSuggestions = (input: SuggestionInput): AiSuggestion[] => {
  const { items, needsGnot, emptyTokens, canChat, max } = input;
  // The service only knows Gno.land, so this card is always the wallet's.
  const atomone = emptyTokensCard('atomone', emptyTokens);
  if (items && items.length > 0) {
    const cards = items.map(fromService).filter(({ kind }) => canChat || kind === 'deposit');
    return [...cards.slice(0, max - atomone.length), ...atomone];
  }
  const gnot: AiSuggestion[] = needsGnot
    ? [{
        kind: 'deposit',
        icon: 'deposit',
        title: `Deposit ${GNOT_SYMBOL} to get started`,
        description: 'Show your address and QR in chat',
        chain: 'gno',
        symbols: [GNOT_SYMBOL],
      }]
    : [];
  return [...gnot, ...atomone, ...emptyTokensCard('gno', emptyTokens)].slice(0, max);
};
