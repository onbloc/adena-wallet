import type { ChatMessage } from '@adena-wallet/ai-sdk';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiMarkdown } from './ai-markdown';
import { AiNotice } from './ai-notice';

/** One question and what answers it. */
export const AiTurn = ({ messages }: { messages: ChatMessage[] }): ReactElement => (
  <>
    {messages.map((message) => {
      switch (message.kind) {
        case 'user':
          return <AiUserBubble key={message.id}>{message.text}</AiUserBubble>;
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
