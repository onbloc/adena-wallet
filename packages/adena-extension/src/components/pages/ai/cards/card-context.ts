import type { AnswerCard } from '@adena-wallet/ai-sdk';

/** What a card may do. None of it approves or signs anything. */
export interface AiCardContext {
  /** The network the wallet is on. */
  chainId: string;
  /** The user has not gone on since, so a form can still be answered. */
  latest: boolean;
  /** Whether a message can be sent now. */
  canAsk: boolean;
  onAsk: (message: string) => void;
  onOpenLink: (url: string) => void;
}

export type AiCardProps<Card extends AnswerCard> = AiCardContext & { card: Card };
