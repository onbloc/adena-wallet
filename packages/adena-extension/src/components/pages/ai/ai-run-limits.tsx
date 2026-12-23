import type { RunLimits } from '@adena-wallet/ai-sdk';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

export const AiRunLimits = ({ limits }: { limits: RunLimits }): ReactElement | null => {
  if (limits.unlimited || limits.limit === 0) return null;
  const { limit, remaining } = limits;
  return (
    <Box>
      <span>
        <b>{`${remaining} of ${limit}`}</b>
        {' free requests left'}
      </span>
      <Bar>
        <Fill style={{ width: `${Math.min(100, (remaining / limit) * 100)}%` }} />
      </Bar>
    </Box>
  );
};

const Box = styled.div`
  ${mixins.flex({ direction: 'row' })};
  ${fonts.body3Reg};
  gap: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  color: ${getTheme('neutral', '_3')};
  background-color: ${getTheme('neutral', '_9')};

  b {
    font-weight: 700;
    color: ${getTheme('neutral', '_1')};
  }
`;

const Bar = styled.div`
  flex: 1;
  height: 4px;
  border-radius: 2px;
  overflow: hidden;
  background-color: ${getTheme('neutral', '_7')};
`;

const Fill = styled.div`
  height: 100%;
  background-color: ${getTheme('primary', '_5')};
`;
