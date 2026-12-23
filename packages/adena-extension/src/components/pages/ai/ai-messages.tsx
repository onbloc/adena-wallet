import type { ChatMessage } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiMarkdown } from './ai-markdown';
import { AiNotice } from './ai-notice';

export const AiMessages = ({ messages }: { messages: ChatMessage[] }): ReactElement => (
  <List>
    {messages.map((message) => {
      switch (message.kind) {
        case 'user':
          return <UserBubble key={message.id}>{message.text}</UserBubble>;
        case 'assistant':
          return <AiMarkdown key={message.id} text={message.text} />;
        case 'proposal':
          return (
            <AiNotice
              key={message.id}
              text='The AI proposed a transaction. Approving it here is not supported yet.'
            />
          );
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
