import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton } from './ai-button';
import { AiIcon } from './ai-icons';

export interface AiNoticeProps {
  text: string;
  tone?: 'info' | 'error';
  action?: { text: string; onClick: () => void; disabled?: boolean };
}

export const AiNotice = ({ text, tone = 'info', action }: AiNoticeProps): ReactElement => (
  <Box role={tone === 'error' ? 'alert' : undefined}>
    <Message>
      {tone === 'error' && <ErrorIcon><AiIcon name='warning' size={16} /></ErrorIcon>}
      <span>{text}</span>
    </Message>
    {action && (
      <AiButton $primary={tone === 'info'} $height={32} onClick={action.onClick} disabled={action.disabled}>
        {action.text}
      </AiButton>
    )}
  </Box>
);

const Box = styled.div`
  ${mixins.flex({ align: 'flex-start' })};
  gap: 10px;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 14px;
  background-color: ${getTheme('neutral', '_9')};
`;

const Message = styled.div`
  ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'flex-start' })};
  gap: 8px;
  font-size: 12.5px;
  line-height: 18px;
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_2')};
`;

const ErrorIcon = styled.span`
  flex-shrink: 0;
  height: 16px;
  margin-top: 1px;
  color: ${getTheme('red', '_4')};
`;
