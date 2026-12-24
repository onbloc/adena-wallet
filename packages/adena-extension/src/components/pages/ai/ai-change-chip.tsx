import { TokenChangeRate } from '@components/molecules';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

/** The change rate on a neutral chip; only the value carries the colour. */
export const AiChangeChip = ({ rate, className }: { rate: number; className?: string }): ReactElement => (
  <Chip className={className}>
    <TokenChangeRate rate={rate} />
  </Chip>
);

const Chip = styled.span`
  flex-shrink: 0;
  padding: 0 5px;
  border-radius: 5px;
  background-color: ${getTheme('neutral', '_8')};

  > span {
    font-size: 12px;
    line-height: 18px;
  }
`;
