import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import styled from 'styled-components';

export const CardSection = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
`;

export const CardNote = styled.p`
  font-size: 12px;
  line-height: 17px;
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_3')};
`;

/** A path or an address, always in full. */
export const CardPath = styled.span`
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  font-weight: 600;
  line-height: 17px;
  word-break: break-all;
`;

export const CardOption = styled.button.attrs({ type: 'button' })`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  width: 100%;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 12px;
  text-align: left;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('neutral', '_9')};

  &:hover {
    background-color: ${getTheme('neutral', '_7')};
  }

  svg {
    flex-shrink: 0;
    color: ${getTheme('neutral', '_4')};
  }
`;

export const SelectableOption = styled(CardOption)`
  border: 1px solid transparent;

  &[aria-pressed='true'] {
    border-color: ${getTheme('primary', '_6')};
  }

  &:disabled {
    opacity: 0.5;
  }
`;

export const CardOptionText = styled.span`
  ${mixins.flex({ align: 'flex-start' })};
  min-width: 0;
  gap: 2px;
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
  overflow-wrap: anywhere;

  small {
    font-size: 11.5px;
    font-weight: 400;
    line-height: 15px;
    color: ${getTheme('neutral', '_3')};
  }
`;

/** A further step offered under an answer. */
export const CardChip = styled.button.attrs({ type: 'button' })`
  align-self: flex-start;
  height: 28px;
  padding: 0 11px;
  border: 1px solid ${getTheme('neutral', 'b')};
  border-radius: 14px;
  font-size: 12px;
  font-weight: 500;
  color: ${getTheme('neutral', '_2')};

  &:hover:not(:disabled) {
    background-color: ${getTheme('neutral', '_7')};
  }

  &[aria-pressed='true'] {
    background-color: ${getTheme('neutral', '_7')};
  }

  &:disabled {
    opacity: 0.5;
  }
`;

export const CardChips = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex-wrap: wrap;
  gap: 6px;
`;
