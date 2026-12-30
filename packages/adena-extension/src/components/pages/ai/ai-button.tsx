import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import styled from 'styled-components';

/** One primary button per screen; the rest are neutral. */
export const AiButton = styled.button.attrs({ type: 'button' })<{
  $primary?: boolean;
  $fill?: boolean;
  $height?: number;
}>`
  ${mixins.flex({ direction: 'row' })};
  flex: ${({ $fill }): string => ($fill ? '1 1 0' : '0 0 auto')};
  min-width: 0;
  height: ${({ $height = 40 }): number => $height}px;
  gap: 6px;
  padding: 0 14px;
  border-radius: 13px;
  font-size: ${({ $primary }): string => ($primary ? '14px' : '13px')};
  font-weight: 600;
  white-space: nowrap;
  color: ${getTheme('neutral', '_1')};
  background-color: ${({ $primary, theme }): string => ($primary ? theme.primary._6 : theme.neutral._7)};

  &:hover:not(:disabled) {
    background-color: ${({ $primary, theme }): string => ($primary ? theme.primary._7 : theme.neutral.b)};
  }

  &:disabled {
    color: ${getTheme('neutral', '_3')};
    background-color: ${getTheme('neutral', '_7')};
  }
`;

export const AiButtonRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'stretch', justify: 'flex-start' })};
  gap: 6px;
`;

export const AiCard = styled.section`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  gap: 12px;
  padding: 14px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 16px;
  background-color: ${getTheme('neutral', '_9')};
`;
