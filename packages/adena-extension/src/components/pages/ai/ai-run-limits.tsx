import type { RunLimits } from '@adena-wallet/ai-sdk';
import { calendarDaysBetween } from '@common/ai/calendar-days';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import dayjs from 'dayjs';
import React, { ReactElement, useEffect, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiCard } from './ai-button';
import { AiComposerDisabled } from './ai-composer';

const LOW_REMAINING = 5;
const RESET_TICK_MS = 60_000;

type Limited = Extract<RunLimits, { unlimited: false }>;

const limited = (limits: RunLimits | undefined): Limited | null =>
  limits && !limits.unlimited && limits.limit > 0 ? limits : null;

export const isOutOfRuns = (limits: RunLimits | undefined): boolean =>
  (limited(limits)?.remaining ?? 1) <= 0;

const periodText = ({ period }: Limited): string => (period === 'week' ? 'this week' : 'today');

const resetText = (resetsAt: number): string =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(resetsAt);

const resetsInText = (resetsAt: number, now: number): string => {
  const reset = dayjs(resetsAt);
  const days = calendarDaysBetween(now, resetsAt);
  const time = reset.format('h:mm A');
  if (days <= 0) return `Resets today at ${time}.`;
  return `Resets in ${days} ${days === 1 ? 'day' : 'days'}, on ${reset.format('ddd, MMM D')} at ${time}.`;
};

export const AiRunLimits = ({ limits }: { limits: RunLimits }): ReactElement | null => {
  const shown = limited(limits);
  if (!shown) return null;
  return (
    <Box>
      <span>
        <b>{`${shown.remaining} of ${shown.limit}`}</b>
        {` free requests left ${periodText(shown)}`}
      </span>
      <Bar limits={shown} />
    </Box>
  );
};

/** The line under the input: how many requests are left once that matters. */
export const AiComposerNote = ({ limits }: { limits: RunLimits | undefined }): ReactElement => {
  const shown = limited(limits);
  return (
    <Note>
      {shown && shown.remaining <= LOW_REMAINING
        ? (
            <>
              <b>{`${shown.remaining} of ${shown.limit}`}</b>
              {` free requests left ${periodText(shown)} on this account`}
            </>
          )
        : 'AI can be wrong. Check before you approve.'}
    </Note>
  );
};

/** Replaces the input of a chat once every request is used. */
export const AiOutOfRunsInput = ({ limits }: { limits: RunLimits | undefined }): ReactElement => {
  const shown = limited(limits);
  return (
    <AiComposerDisabled role='status'>
      {shown ? `No free requests left until ${resetText(shown.resetsAt)}` : 'No free requests left'}
    </AiComposerDisabled>
  );
};

export const AiOutOfRunsCard = ({
  limits,
  onClickWallet,
}: {
  limits: RunLimits | undefined;
  onClickWallet: () => void;
}): ReactElement | null => {
  const shown = limited(limits);
  if (!shown) return null;
  return (
    <>
      <AiComposerDisabled>No free requests left</AiComposerDisabled>
      <AiCard style={{ padding: 16 }}>
        <CardHead>
          <b>{`${shown.remaining} of ${shown.limit} left`}</b>
          <span>Free plan</span>
        </CardHead>
        <Bar limits={shown} />
        <p>{`This account has used all ${shown.limit} free AI requests for ${periodText(shown)}. Your wallet works as usual.`}</p>
        <ResetText resetsAt={shown.resetsAt} />
        <AiButton $primary onClick={onClickWallet}>Back to Wallet</AiButton>
      </AiCard>
    </>
  );
};

/** Keeps the days left right on a screen that stays open past midnight. */
const ResetText = ({ resetsAt }: { resetsAt: number }): ReactElement => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), RESET_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return <Reset>{resetsInText(resetsAt, now)}</Reset>;
};

/** Fills up as requests are used. */
const Bar = ({ limits: { limit, remaining } }: { limits: Limited }): ReactElement => (
  <Track role='img' aria-label={`${limit - remaining} of ${limit} requests used`}>
    <span style={{ width: `${Math.min(100, ((limit - remaining) / limit) * 100)}%` }} />
  </Track>
);

const Box = styled.div`
  ${mixins.flex({ direction: 'row' })};
  height: 40px;
  gap: 10px;
  padding: 0 12px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 12px;
  font-size: 12px;
  white-space: nowrap;
  color: ${getTheme('neutral', '_3')};

  b {
    font-weight: 700;
    color: ${getTheme('neutral', '_1')};
  }
`;

const Track = styled.span`
  display: flex;
  flex: 1 0 auto;
  height: 4px;
  border-radius: 2px;
  overflow: hidden;
  background-color: ${getTheme('neutral', '_7')};

  span {
    border-radius: 2px;
    background-color: ${getTheme('neutral', '_3')};
  }
`;

const Note = styled.p`
  padding: 0 2px;
  font-size: 11px;
  line-height: 15px;
  color: ${getTheme('neutral', '_3')};

  b {
    font-weight: 700;
    color: ${getTheme('neutral', '_2')};
  }
`;

const CardHead = styled.div`
  ${mixins.flex({ direction: 'row', align: 'baseline', justify: 'space-between' })};

  b {
    font-size: 18px;
    font-weight: 700;
    line-height: 24px;
  }

  span {
    font-size: 12px;
    color: ${getTheme('neutral', '_3')};
  }

  & ~ p {
    font-size: 13px;
    line-height: 19px;
    color: ${getTheme('neutral', '_2')};
  }
`;

const Reset = styled.span`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;
