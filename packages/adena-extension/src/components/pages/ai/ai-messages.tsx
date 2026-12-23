import type { ChatMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiMarkdown } from './ai-markdown';
import { AiNotice } from './ai-notice';

export interface AiMessagesProps {
  messages: ChatMessage[];
  renderProposal: (request: TransactionRequest) => ReactNode;
}

export const AiMessages = ({ messages, renderProposal }: AiMessagesProps): ReactElement => (
  <List>
    {messages.map((message) => {
      switch (message.kind) {
        case 'user':
          return <UserBubble key={message.id}>{message.text}</UserBubble>;
        case 'assistant':
          return <AiMarkdown key={message.id} text={message.text} />;
        case 'proposal':
          return message.proposal.status === 'valid'
            ? <React.Fragment key={message.id}>{renderProposal(message.proposal.request)}</React.Fragment>
            : <AiNotice key={message.id} text='The AI proposed a transaction Adena does not support.' />;
      }
    })}
  </List>
);

const List = styled.div`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  gap: 14px;
`;

const UserBubble = styled.p`
  ${fonts.body2Reg};
  align-self: flex-end;
  max-width: 85%;
  padding: 8px 12px;
  border-radius: 14px 14px 4px 14px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background-color: ${getTheme('neutral', '_7')};
`;
