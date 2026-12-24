import type { AnswerCard } from '@adena-wallet/ai-sdk';
import type { ReactNode } from 'react';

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
  /** The text of the answer, for a card that shows it between its own parts. */
  answer?: ReactNode;
  /** What the user wrote that this card answers. */
  question?: string;
  /** The text of this answer may still arrive. */
  answering?: boolean;
}

export type AiCardProps<Card extends AnswerCard> = AiCardContext & { card: Card };
