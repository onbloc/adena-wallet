import { AiSchedule, isRunning } from '@common/ai/ai-schedule';
import { actionText, conditionText, intervalText, NOT_STOPPED_TEXT, progressText } from '@common/ai/ai-schedule-text';
import { shortenAddress } from '@common/ai/transaction-text';
import { useAiSchedules } from '@hooks/ai/use-ai-schedules';
import { useStopSchedule } from '@hooks/ai/use-stop-schedule';
import mixins from '@styles/mixins';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiButton, AiCard } from './ai-button';
import { AiIcon } from './ai-icons';
import { AiWarning } from './ai-proposal-card';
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
  const { stopping, failed, stop } = useStopSchedule();
  const when = trigger.kind === 'price' ? `When ${conditionText(trigger)}` : intervalText(intervalSeconds);
  return (
    <>
      <RowBox>
        <CardOptionText>
          {actionText(action)}
          <small>{`${when} · ${state === 'starting' ? 'Starting...' : progressText(schedule)}`}</small>
          <small>{`From ${shortenAddress(owner)}`}</small>
        </CardOptionText>
        <AiButton $height={32} disabled={stopping} onClick={(): void => void stop(schedule)}>
          {stopping ? 'Stopping...' : 'Stop'}
        </AiButton>
      </RowBox>
      {failed && (
        <AiWarning role='alert'>
          <AiIcon name='warning' />
          {NOT_STOPPED_TEXT}
        </AiWarning>
      )}
    </>
  );
};

const RowBox = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  gap: 10px;
`;
