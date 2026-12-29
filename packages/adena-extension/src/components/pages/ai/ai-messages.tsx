import type { AnswerCard, ChatMessage, ProposalDisplay, TransactionRequest } from '@adena-wallet/ai-sdk';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiMarkdown } from './ai-markdown';
import { AiNotice } from './ai-notice';

const isQuestionOf = (previous: ChatMessage | undefined, text: string): boolean =>
  previous?.kind === 'card' && previous.card.kind === 'input_request' && previous.card.question === text;

/** Cards of which the answer's text is a part, not what follows them. */
const holdsAnswer = (card: AnswerCard): boolean =>
  card.kind === 'exchanges' || (card.kind === 'realms' && card.purpose !== undefined);

/** One question and what answers it. */
export const AiTurn = ({
  messages,
  renderProposal,
  renderCard,
  unfinished,
}: {
  messages: ChatMessage[];
  /** Ids of the answers still being written, whose last number may not be complete. */
  unfinished?: readonly string[];
  renderProposal: (request: TransactionRequest, display: ProposalDisplay) => ReactNode;
  renderCard: (card: AnswerCard, answer?: ReactNode) => ReactNode;
}): ReactElement => {
  const textOf = ({ id, text }: { id: string; text: string }): ReactElement =>
    <AiMarkdown key={id} text={text} maskNumbers={unfinished?.includes(id)} />;
  /** The message a card before this one shows itself. */
  const isHeld = (index: number): boolean => {
    const previous = messages[index - 1];
    return previous?.kind === 'card' && holdsAnswer(previous.card) && messages[index].kind === 'assistant';
  };
  const parts = messages.map((message, index) => {
    switch (message.kind) {
      case 'user':
        return <AiUserBubble key={message.id}>{message.text}</AiUserBubble>;
      case 'assistant':
        // The service repeats the question of a form as text, for clients without forms.
        if (isQuestionOf(messages[index - 1], message.text) || isHeld(index)) return null;
        return textOf(message);
      case 'proposal':
        return message.proposal.status === 'valid'
          ? (
              // Another transaction under the same id starts a new card, without the checks of the old one.
              <React.Fragment key={`${message.id}:${JSON.stringify(message.proposal.request)}`}>
                {renderProposal(message.proposal.request, message.proposal.display)}
              </React.Fragment>
            )
          : (
              <AiNotice
                key={message.id}
                text={message.proposal.reason === 'unsupported_version'
                  ? 'This proposal needs a newer version of Adena. Update Adena, then ask again.'
                  : 'The AI proposed a transaction Adena does not support.'}
              />
            );
      case 'card': {
        const next = messages[index + 1];
        const answer = holdsAnswer(message.card) && next?.kind === 'assistant' ? textOf(next) : undefined;
        // Only a schedule card signs, so other terms start it anew. Forms keep what was typed.
        const key = message.card.kind === 'schedule' ? `${message.id}:${JSON.stringify(message.card)}` : message.id;
        return <React.Fragment key={key}>{renderCard(message.card, answer)}</React.Fragment>;
      }
    }
  });
  return <>{parts}</>;
};

export const AiUserBubble = styled.p`
  align-self: flex-end;
  max-width: 270px;
  padding: 7px 12px;
  border-radius: 14px 14px 4px 14px;
  font-size: 13px;
  line-height: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_2')};
  background-color: ${getTheme('neutral', '_7')};
`;
