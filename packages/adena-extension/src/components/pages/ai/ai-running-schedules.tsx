import { AiSchedule, isRunning } from '@common/ai/ai-schedule';
import { actionText, conditionText, intervalText, progressText } from '@common/ai/ai-schedule-text';
import { stopSchedule } from '@common/ai/start-ai-schedule';
import { shortenAddress } from '@common/ai/transaction-text';
import { useAiSchedules } from '@hooks/ai/use-ai-schedules';
import mixins from '@styles/mixins';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton, AiCard } from './ai-button';
import { CardOptionText } from './cards/card-parts';

/** Schedules of every account, as they all run while the wallet is unlocked. */
export const AiRunningSchedules = (): ReactElement | null => {
  const running = useAiSchedules()?.filter(isRunning) ?? [];
  if (running.length === 0) return null;
  return (
    <AiCard aria-label='Running schedules'>
      {running.map(schedule => <Row key={schedule.id} schedule={schedule} />)}
    </AiCard>
  );
};

const Row = ({ schedule }: { schedule: AiSchedule }): ReactElement => {
  const { owner, trigger, action, intervalSeconds, state } = schedule;
  const when = trigger.kind === 'price' ? `When ${conditionText(trigger)}` : intervalText(intervalSeconds);
  return (
    <RowBox>
      <CardOptionText>
        {actionText(action)}
        <small>{`${when} · ${state === 'starting' ? 'Starting...' : progressText(schedule)}`}</small>
        <small>{`From ${shortenAddress(owner)}`}</small>
      </CardOptionText>
      <AiButton
        $height={32}
        onClick={(): void => {
          stopSchedule(schedule).catch(console.warn);
        }}
      >
        Stop
      </AiButton>
    </RowBox>
  );
};

const RowBox = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  gap: 10px;
`;
