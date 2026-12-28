import { useAi } from '@hooks/ai/use-ai';
import useAppNavigate from '@hooks/use-app-navigate';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiIcon } from './ai-icons';

/** Switches between the wallet and AI mode; hidden while the beta is off in Labs. */
export const AiModeButton = (): ReactElement | null => {
  const { labsEnabled, active, unsupportedReason, setMode } = useAi();
  const { navigate } = useAppNavigate();

  if (!labsEnabled) return null;

  const onClick = (): void => {
    setMode(!active)
      .then(() => navigate(RoutePath.Wallet, { replace: true }))
      .catch(console.warn);
  };

  return (
    <StyledButton
      type='button'
      disabled={unsupportedReason !== null}
      title={unsupportedReason ?? undefined}
      aria-label={active ? 'Switch to wallet mode' : 'Switch to AI mode'}
      onClick={onClick}
    >
      <AiIcon name={active ? 'wallet' : 'sparkle'} size={13} />
      {active ? 'Wallet' : 'AI'}
      {!active && <sup>beta</sup>}
    </StyledButton>
  );
};

const StyledButton = styled.button`
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px 0 8px;
  border-radius: 14px;
  font-size: 13px;
  font-weight: 700;
  color: ${getTheme('neutral', '_2')};
  background-color: ${getTheme('neutral', '_7')};

  sup {
    align-self: flex-start;
    margin: 6px 0 0 -2px;
    font-size: 8px;
    font-weight: 600;
    line-height: 8px;
  }

  &:hover:not(:disabled) {
    background-color: ${getTheme('neutral', 'b')};
  }

  &:disabled {
    opacity: 0.4;
  }
`;
