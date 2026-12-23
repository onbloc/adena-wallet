import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton } from './ai-button';
import { AiIcon } from './ai-icons';
import { AiLabel } from './ai-layout';

export interface AiResumeCardProps {
  state: string;
  request: string;
  onResume: () => void;
  onDismiss: () => void;
}

/** Leads back to work that is not finished. */
export const AiResumeCard = ({ state, request, onResume, onDismiss }: AiResumeCardProps): ReactElement => (
  <Card>
    <Text>
      <AiLabel>{state}</AiLabel>
      <b>{request}</b>
    </Text>
    <AiButton $height={32} style={{ borderRadius: 11 }} onClick={onResume}>Resume</AiButton>
    <CloseButton type='button' aria-label='Dismiss' title='Dismiss' onClick={onDismiss}>
      <AiIcon name='close' size={14} />
    </CloseButton>
  </Card>
);

const Card = styled.section`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 8px;
  padding: 10px 10px 10px 12px;
  border: 1px solid ${getTheme('neutral', 'b')};
  border-radius: 14px;
  background-color: ${getTheme('neutral', '_9')};
`;

const Text = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  flex: 1;
  min-width: 0;
  gap: 2px;

  b {
    overflow: hidden;
    font-size: 13px;
    font-weight: 600;
    line-height: 18px;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: ${getTheme('neutral', '_2')};
  }
`;

const CloseButton = styled.button`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  color: ${getTheme('neutral', '_3')};
`;
