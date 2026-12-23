import type { ProgressStatus, ProgressStep } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled, { keyframes } from 'styled-components';

import { AiCard } from './ai-button';
import { AiIcon } from './ai-icons';
import { AiLabel } from './ai-layout';

const statusText = (reconnecting: boolean): string =>
  reconnecting ? 'Reconnecting...' : 'Waiting for the answer';

const STATUS_TEXT: Record<ProgressStatus, string> = {
  pending: 'Waiting',
  active: 'In progress',
  done: 'Done',
  failed: 'Failed',
  skipped: 'Not checked',
};

/** Shown until the first part of an answer arrives, with the steps of the run when the service sends them. */
export const AiWorkingCard = ({ reconnecting, steps = [] }: {
  reconnecting: boolean;
  steps?: readonly ProgressStep[];
}): ReactElement => (
  <>
    <AiCard role='status'>
      <AiLabel>Working on it</AiLabel>
      {steps.length > 0
        ? <Steps>{steps.map(step => <Step key={step.id} step={step} />)}</Steps>
        : (
            <Row>
              <Spinner aria-hidden $size={18} />
              <b>{statusText(reconnecting)}</b>
            </Row>
          )}
    </AiCard>
    <Skeleton aria-hidden>
      <span style={{ width: '86%' }} />
      <span style={{ width: '64%' }} />
    </Skeleton>
  </>
);

const Step = ({ step: { title, status } }: { step: ProgressStep }): ReactElement => (
  <StepRow $status={status}>
    {status === 'active'
      ? <Spinner aria-hidden $size={18} />
      : (
          <Mark aria-hidden $status={status}>
            {status === 'done' && <AiIcon name='check' size={12} />}
            {status === 'failed' && <AiIcon name='close' size={12} />}
            {status === 'skipped' && '–'}
          </Mark>
        )}
    <span>
      <Hidden>{`${STATUS_TEXT[status]}: `}</Hidden>
      {title}
      {(status === 'failed' || status === 'skipped') && <small aria-hidden>{STATUS_TEXT[status]}</small>}
    </span>
  </StepRow>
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

const Steps = styled.ul`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const StepRow = styled.li<{ $status: ProgressStatus }>`
  ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'flex-start' })};
  gap: 10px;
  font-size: 13px;
  font-weight: ${({ $status }): number => ($status === 'active' ? 600 : 500)};
  line-height: 18px;
  overflow-wrap: anywhere;
  color: ${({ $status, theme }): string =>
    $status === 'active' ? theme.neutral._1 : $status === 'pending' ? theme.neutral._4 : theme.neutral._2};

  small {
    display: block;
    font-size: 11.5px;
    font-weight: 400;
    line-height: 15px;
    color: ${getTheme('neutral', '_3')};
  }
`;

const Mark = styled.span<{ $status: ProgressStatus }>`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  color: ${({ $status, theme }): string =>
    $status === 'done' ? theme.green._5 : $status === 'failed' ? theme.red._4 : theme.neutral._3};
  background-color: ${getTheme('neutral', '_7')};
`;

const Hidden = styled.span`
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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
