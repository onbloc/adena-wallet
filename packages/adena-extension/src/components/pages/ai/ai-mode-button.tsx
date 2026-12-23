import { useAi } from '@hooks/ai/use-ai';
import useAppNavigate from '@hooks/use-app-navigate';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiIcon } from './ai-icons';

/** Switches between the wallet and AI mode; hidden until the beta is on in Labs. */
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
      $primary={!active}
      disabled={unsupportedReason !== null}
      title={unsupportedReason ?? undefined}
      aria-label={active ? 'Switch to wallet mode' : 'Switch to AI mode'}
      onClick={onClick}
    >
      <AiIcon name={active ? 'wallet' : 'sparkle'} size={12} />
      {active ? 'Wallet' : 'AI'}
      {!active && <sup>beta</sup>}
    </StyledButton>
  );
};

const StyledButton = styled.button<{ $primary: boolean }>`
  ${fonts.body3Bold};
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 10px;
  border-radius: 12px;
  color: ${({ $primary, theme }): string => ($primary ? theme.primary._3 : theme.neutral._2)};
  background-color: ${({ $primary, theme }): string => ($primary ? theme.primary._9 : theme.neutral._7)};

  sup {
    font-size: 8px;
    line-height: 8px;
    align-self: flex-start;
    margin-top: 6px;
  }

  &:hover:not(:disabled) {
    background-color: ${getTheme('neutral', 'b')};
  }

  &:disabled {
    opacity: 0.4;
  }
`;
