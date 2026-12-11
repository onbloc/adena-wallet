import { fonts, FontsType } from '@styles/theme';
import styled, { css, RuleSet } from 'styled-components';

interface TokenBalanceWrapperProps {
  orientation: 'VERTICAL' | 'HORIZONTAL';
  fontColor: string;
  fontStyleKey: FontsType;
  minimumFontSize: string;
  lineHeight?: string;
  maxWidth?: number;
  truncateDecimal: boolean;
}

// Integer, decimals and denom share one wrapping row. The decimals take no room
// when the row decides where to wrap, so they shrink first; only when the
// integer and denom alone do not fit does the denom move to its own line.
const truncateDecimalStyle = css`
  flex-direction: row;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: flex-start;
  text-align: start;
  column-gap: 0;
  max-width: 100%;
  min-width: 0;

  .highlight-number {
    display: contents;
  }

  .highlight-number .value.decimal {
    flex: 1 1 0;
    max-width: max-content;
  }

  /* A symbol wider than the row on its own breaks across lines rather than overflow. */
  .denom-wrapper {
    flex: none;
    max-width: calc(100% - 4px);
    margin-left: 4px;
    overflow-wrap: anywhere;
  }
`;

export const TokenBalanceWrapper = styled.div.withConfig({
  shouldForwardProp: (prop): boolean =>
    ![
      'orientation',
      'fontColor',
      'fontStyleKey',
      'minimumFontSize',
      'lineHeight',
      'maxWidth',
      'truncateDecimal',
    ].includes(prop),
})<TokenBalanceWrapperProps>`
  display: flex;
  flex-direction: ${({ orientation }): 'column' | 'row' =>
    orientation === 'HORIZONTAL' ? 'row' : 'column'};
  ${({ orientation, maxWidth }): RuleSet =>
    orientation === 'HORIZONTAL'
      ? css`
          flex-direction: row;
        `
      : maxWidth
        ? css`
            flex-flow: row wrap;
            max-width: ${maxWidth}px;
          `
        : css`
            flex-direction: column;
          `}
  width: fit-content;
  height: auto;
  text-align: center;
  justify-content: center;
  align-items: flex-start;
  column-gap: 4px;

  .denom-wrapper {
    display: inline-flex;

    .denom {
      display: contents;
      color: ${({ fontColor }): string => fontColor};
      ${({ fontStyleKey }): RuleSet => fonts[fontStyleKey]};
      ${({ lineHeight }): RuleSet =>
        lineHeight
          ? css`
              line-height: ${lineHeight};
            `
          : css``};
    }
  }

  ${({ truncateDecimal }): RuleSet | false => truncateDecimal && truncateDecimalStyle}
`;
