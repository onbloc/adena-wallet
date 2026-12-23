import { AiActivity } from '@common/ai/ai-activity';
import { ACTIVITY_STATE_TEXT, activityItemTarget, activityItemTitle } from '@common/ai/transaction-text';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import dayjs from 'dayjs';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

export interface AiActivityListProps {
  activities: AiActivity[];
  onOpenScanner: (hash: string) => void;
}

export const AiActivityList = ({ activities, onOpenScanner }: AiActivityListProps): ReactElement => (
  <List>
    {activities.map(({ id, items, state, hash, createdAt }) => (
      <Row
        key={id}
        type='button'
        disabled={!hash}
        onClick={(): void => onOpenScanner(hash ?? '')}
      >
        <Line>
          <strong>
            {activityItemTitle(items[0])}
            {items.length > 1 && ` +${items.length - 1}`}
          </strong>
          <time dateTime={new Date(createdAt).toISOString()}>{dayjs(createdAt).format('MMM D, HH:mm')}</time>
        </Line>
        <Target>{activityItemTarget(items[0])}</Target>
        <State $state={state}>{ACTIVITY_STATE_TEXT[state]}</State>
      </Row>
    ))}
  </List>
);

const List = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
`;

const Row = styled.button`
  ${mixins.flex({ align: 'stretch' })};
  font-size: 11.5px;
  line-height: 15px;
  gap: 2px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  text-align: left;
  background-color: ${getTheme('neutral', '_9')};

  &:not(:disabled):hover {
    background-color: ${getTheme('neutral', '_7')};
  }

  &:disabled {
    cursor: default;
  }
`;

const Line = styled.span`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  gap: 8px;

  strong {
    font-size: 13px;
    font-weight: 600;
    line-height: 17px;
    color: ${getTheme('neutral', '_2')};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  time {
    flex-shrink: 0;
    color: ${getTheme('neutral', '_3')};
  }
`;

const Target = styled.span`
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_3')};
`;

const State = styled.span<{ $state: AiActivity['state'] }>`
  color: ${({ $state, theme }): string =>
    $state === 'confirmed' ? theme.green._5 : $state === 'failed' ? theme.red._4 : theme.neutral._2};
`;
