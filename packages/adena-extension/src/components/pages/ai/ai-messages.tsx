import type { AnswerCard, ChatMessage, ProposalDisplay, TransactionRequest } from '@adena-wallet/ai-sdk';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiMarkdown } from './ai-markdown';
import { AiNotice } from './ai-notice';

const isQuestionOf = (previous: ChatMessage | undefined, text: string): boolean =>
  previous?.kind === 'card' && previous.card.kind === 'input_request' && previous.card.question === text;

/** One question and what answers it. */
export const AiTurn = ({
  messages,
  renderProposal,
  renderCard,
  unfinished,
}: {
  messages: ChatMessage[];
  /** Ids of the answers still being written, whose numbers are not shown yet. */
  unfinished?: readonly string[];
  renderProposal: (request: TransactionRequest, display: ProposalDisplay) => ReactNode;
  renderCard: (card: AnswerCard) => ReactNode;
}): ReactElement => (
  <>
    {messages.map((message, index) => {
      switch (message.kind) {
        case 'user':
          return <AiUserBubble key={message.id}>{message.text}</AiUserBubble>;
        case 'assistant':
          // The service repeats the question of a form as text, for clients without forms.
          if (isQuestionOf(messages[index - 1], message.text)) return null;
          return <AiMarkdown key={message.id} text={message.text} maskNumbers={unfinished?.includes(message.id)} />;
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
        case 'card':
          return <React.Fragment key={message.id}>{renderCard(message.card)}</React.Fragment>;
      }
    })}
  </>
);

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
