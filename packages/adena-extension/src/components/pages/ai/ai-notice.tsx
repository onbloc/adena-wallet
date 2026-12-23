import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

export interface AiNoticeProps {
  text: string;
  tone?: 'info' | 'error';
  action?: { text: string; onClick: () => void; disabled?: boolean };
}

export const AiNotice = ({ text, tone = 'info', action }: AiNoticeProps): ReactElement => (
  <Box role={tone === 'error' ? 'alert' : undefined} $tone={tone}>
    <span>{text}</span>
    {action && (
      <ActionButton type='button' onClick={action.onClick} disabled={action.disabled}>
        {action.text}
      </ActionButton>
    )}
  </Box>
);

const Box = styled.div<{ $tone: 'info' | 'error' }>`
  ${mixins.flex({ align: 'flex-start' })};
  ${fonts.body3Reg};
  gap: 10px;
  width: 100%;
  padding: 12px;
  border-radius: 12px;
  color: ${({ $tone, theme }): string => ($tone === 'error' ? theme.red._3 : theme.neutral._3)};
  background-color: ${getTheme('neutral', '_9')};
`;

const ActionButton = styled.button`
  ${fonts.body3Bold};
  padding: 6px 12px;
  border-radius: 10px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('primary', '_6')};

  &:disabled {
    opacity: 0.4;
  }
`;
