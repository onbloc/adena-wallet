import { usePinnedTurn } from '@hooks/ai/use-pinned-turn';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiIcon } from './ai-icons';
import { AiLayout } from './ai-layout';

/** A chat: the last question sits at the top and its answer grows below it. */
export const AiThread = ({
  networkName,
  header,
  footer,
  turns,
  children,
}: {
  networkName: string;
  header: ReactNode;
  footer: ReactNode;
  /** One element per question, with everything that answers it. */
  turns: ReactNode[];
  /** Follows the last turn, such as its progress. */
  children?: ReactNode;
}): ReactElement => {
  const { bodyRef, lastTurnRef, hasMoreBelow, onScroll, scrollToEnd, scrollToEarlier }
    = usePinnedTurn(turns.length);
  return (
    <AiLayout
      networkName={networkName}
      header={header}
      footer={footer}
      bodyRef={bodyRef}
      onScroll={onScroll}
      overlay={hasMoreBelow && (
        <DownButton type='button' aria-label='Scroll to the end' onClick={scrollToEnd}>
          <AiIcon name='arrowDown' />
        </DownButton>
      )}
    >
      {turns.length === 0 && <Turn>{children}</Turn>}
      {turns.map((turn, index) => {
        const last = index === turns.length - 1;
        return (
          // The id of a new question changes once the service stored it.
          <Turn key={index} ref={last ? lastTurnRef : undefined} $last={last}>
            {last && index > 0 && (
              <EarlierButton type='button' onClick={scrollToEarlier}>
                <AiIcon name='arrowUp' size={11} />
                Earlier messages
              </EarlierButton>
            )}
            {turn}
            {last && children}
          </Turn>
        );
      })}
    </AiLayout>
  );
};

// The last turn fills the screen, so its question can sit at the top.
const Turn = styled.section<{ $last?: boolean }>`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  gap: 10px;
  min-height: ${({ $last }): string => ($last ? '100%' : '0')};

  & + & {
    margin-top: 16px;
  }
`;

const EarlierButton = styled.button`
  ${mixins.flex({ direction: 'row' })};
  align-self: center;
  flex-shrink: 0;
  height: 22px;
  gap: 4px;
  padding: 0 10px;
  border-radius: 11px;
  font-size: 11px;
  color: ${getTheme('neutral', '_3')};
  background-color: ${getTheme('neutral', '_7')};
`;

const DownButton = styled.button`
  ${mixins.flex()};
  width: 32px;
  height: 32px;
  border-radius: 16px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', 'b')};
`;
