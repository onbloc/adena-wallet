import mixins from '@styles/mixins';
import { fonts, FontsType } from '@styles/theme';
import styled, { css, RuleSet } from 'styled-components';

interface HighlightNumberWrapperProps {
  fontColor: string;
  fontStyleKey: FontsType;
  minimumFontSize: string;
  lineHeight?: string;
}

export const HighlightNumberWrapper = styled.div.withConfig({
  shouldForwardProp: (prop): boolean =>
    !['fontColor', 'fontStyleKey', 'minimumFontSize', 'lineHeight'].includes(prop),
})<HighlightNumberWrapperProps>`
  ${mixins.flex({ direction: 'row', align: 'baseline', justify: 'normal' })};
  ${mixins.tabularNums()};
  width: fit-content;
  max-width: 100%;
  min-width: 0;
  height: auto;
  white-space: nowrap;

  .value {
    display: block;
    flex-shrink: 0;
    color: ${({ fontColor }): string => fontColor};
    text-align: bottom;

    ${({ fontStyleKey }): RuleSet => fonts[fontStyleKey]};
    ${({ lineHeight }): RuleSet =>
      lineHeight
        ? css`
            line-height: ${lineHeight};
          `
        : css``};

    // Only the decimals give way when the row runs out of width.
    &.decimal {
      flex-shrink: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      font-size: ${({ minimumFontSize }): string => minimumFontSize};
    }
  }
`;
