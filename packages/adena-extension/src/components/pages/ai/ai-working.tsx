import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled, { keyframes } from 'styled-components';

import { AiCard } from './ai-button';
import { AiLabel } from './ai-layout';

const statusText = (reconnecting: boolean): string =>
  reconnecting ? 'Reconnecting...' : 'Waiting for the answer';

/** Shown until the first part of an answer arrives. */
export const AiWorkingCard = ({ reconnecting }: { reconnecting: boolean }): ReactElement => (
  <>
    <AiCard role='status'>
      <AiLabel>Working on it</AiLabel>
      <Row>
        <Spinner aria-hidden $size={18} />
        <b>{statusText(reconnecting)}</b>
      </Row>
    </AiCard>
    <Skeleton aria-hidden>
      <span style={{ width: '86%' }} />
      <span style={{ width: '64%' }} />
    </Skeleton>
  </>
);

/** Shown while the answer is being written. */
export const AiWorkingLine = ({ reconnecting }: { reconnecting: boolean }): ReactElement => (
  <Line role='status'>
    <Spinner aria-hidden $size={14} />
    {reconnecting ? statusText(true) : 'Working on it...'}
  </Line>
);

const spin = keyframes`
  to { transform: rotate(360deg); }
`;

const pulse = keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: 0.45; }
`;

const Spinner = styled.span<{ $size: number }>`
  flex-shrink: 0;
  width: ${({ $size }): number => $size}px;
  height: ${({ $size }): number => $size}px;
  border: 2px solid ${getTheme('neutral', 'b')};
  border-top-color: ${getTheme('neutral', '_2')};
  border-radius: 50%;
  animation: ${spin} 0.9s linear infinite;

  @media (prefers-reduced-motion: reduce) {
    animation: none;
  }
`;

const Row = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 10px;
  font-size: 13px;
  line-height: 18px;

  b {
    font-weight: 600;
  }
`;

const Line = styled(Row)`
  gap: 6px;
  font-size: 12px;
  color: ${getTheme('neutral', '_3')};
`;

const Skeleton = styled.div`
  ${mixins.flex({ align: 'flex-start' })};
  gap: 8px;
  padding: 4px 2px 0;

  span {
    height: 10px;
    border-radius: 5px;
    background-color: ${getTheme('neutral', '_7')};
    animation: ${pulse} 1.4s ease-in-out infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    span {
      animation: none;
    }
  }
`;
