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

/** Which of the listed steps the run is at. */
const stepNumber = (steps: readonly ProgressStep[]): number => {
  const active = steps.findIndex(({ status }) => status === 'active');
  if (active >= 0) return active + 1;
  return Math.min(steps.filter(({ status }) => status !== 'pending').length + 1, steps.length);
};

const REALM_PATH = /(gno\.land\/[rp]\/[a-z0-9_/-]*[a-z0-9_-])/;

const Detail = ({ text }: { text: string }): ReactElement => (
  <small>
    {text.split(REALM_PATH).map((part, index) =>
      (index % 2 === 1 ? <code key={index}>{part}</code> : part))}
  </small>
);

/** Shown until the first part of an answer arrives, with the steps of the run when the service sends them. */
export const AiWorkingCard = ({ reconnecting, steps = [], understood = null, onEdit, canEdit = false }: {
  reconnecting: boolean;
  steps?: readonly ProgressStep[];
  understood?: string | null;
  /** Stops the run and gives the request back to the input. */
  onEdit?: () => void;
  canEdit?: boolean;
}): ReactElement => {
  // The restated request takes the place of the step that says it was understood.
  const listed = understood ? steps.filter(({ id }) => id !== 'understand') : steps;
  const detailed = understood !== null || steps.some(({ detail }) => detail);
  return (
    <>
      <AiCard role='status'>
        <Header>
          <AiLabel>Working on it</AiLabel>
          {detailed && listed.length > 0 && <StepCount>{`Step ${stepNumber(listed)} of ${listed.length}`}</StepCount>}
        </Header>
        {understood !== null && (
          <Understood>
            <p>
              <span>Understood: </span>
              {understood}
            </p>
            {onEdit && <button type='button' disabled={!canEdit} onClick={onEdit}>Edit</button>}
          </Understood>
        )}
        {listed.length > 0
          ? <Steps>{listed.map(step => <Step key={step.id} step={step} />)}</Steps>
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
};

const Step = ({ step: { title, status, detail } }: { step: ProgressStep }): ReactElement => (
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
      {detail && <Detail text={detail} />}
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

const Header = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  gap: 8px;
`;

const StepCount = styled.span`
  font-size: 11.5px;
  line-height: 14px;
  color: ${getTheme('neutral', '_3')};
`;

const Understood = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid ${getTheme('neutral', '_7')};

  p {
    min-width: 0;
    overflow: hidden;
    font-size: 12.5px;
    line-height: 18px;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: ${getTheme('neutral', '_2')};
  }

  p span {
    color: ${getTheme('neutral', '_3')};
  }

  button {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 600;
    text-decoration: underline;
    color: ${getTheme('neutral', '_3')};
  }

  button:disabled {
    opacity: 0.5;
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
  font-weight: ${({ $status }): number => ($status === 'active' || $status === 'pending' ? 600 : 500)};
  line-height: 18px;
  overflow-wrap: anywhere;
  color: ${({ $status, theme }): string =>
    $status === 'active' ? theme.neutral._1 : $status === 'pending' ? theme.neutral._3 : theme.neutral._2};

  > span:last-child {
    min-width: 0;
  }

  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }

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
  border: ${({ $status, theme }): string => ($status === 'pending' ? `2px solid ${theme.neutral.b}` : 'none')};
  border-radius: 50%;
  color: ${({ $status, theme }): string =>
    $status === 'done' ? theme.green._5 : $status === 'failed' ? theme.red._4 : theme.neutral._3};
  background-color: ${({ $status, theme }): string => ($status === 'pending' ? 'transparent' : theme.neutral._7)};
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
