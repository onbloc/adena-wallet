import mixins from '@styles/mixins';
import { fonts, FontsType } from '@styles/theme';
import styled, { css, RuleSet } from 'styled-components';

interface HighlightNumberWrapperProps {
  fontColor: string;
  fontStyleKey: FontsType;
  minimumFontSize: string;
  lineHeight?: string;
  truncateDecimal: boolean;
}

// Keeps the amount on one line: the integer stays whole and only the decimals
// shrink, ending in an ellipsis. Same rendering as the default at normal widths.
const truncateDecimalStyle = css`
  align-items: baseline;
  max-width: 100%;
  min-width: 0;
  white-space: nowrap;

  .value {
    display: block;
    flex: none;

    /* An integer wider than the row on its own breaks across lines rather than overflow. */
    &.integer {
      max-width: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    &.decimal {
      flex: 0 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }
`;

export const HighlightNumberWrapper = styled.div.withConfig({
  shouldForwardProp: (prop): boolean =>
    !['fontColor', 'fontStyleKey', 'minimumFontSize', 'lineHeight', 'truncateDecimal'].includes(
      prop,
    ),
})<HighlightNumberWrapperProps>`
  ${mixins.flex({ direction: 'row', align: 'normal', justify: 'normal' })};
  ${mixins.tabularNums()};
  width: fit-content;
  height: auto;

  .value {
    display: contents;
    color: ${({ fontColor }): string => fontColor};
    text-align: bottom;

    ${({ fontStyleKey }): RuleSet => fonts[fontStyleKey]};
    ${({ lineHeight }): RuleSet =>
      lineHeight
        ? css`
            line-height: ${lineHeight};
          `
        : css``};

    &.decimal {
      font-size: ${({ minimumFontSize }): string => minimumFontSize};
    }
  }

  ${({ truncateDecimal }): RuleSet | false => truncateDecimal && truncateDecimalStyle}
`;
