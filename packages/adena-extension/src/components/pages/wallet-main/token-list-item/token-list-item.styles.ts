import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import styled, { css } from 'styled-components';

// The wrapper is a column so the vesting panel can expand underneath the row
// while both stay inside one rounded, hover-highlighted surface.
export const TokenListItemWrapper = styled.div<{ $disabled?: boolean; $withPrice?: boolean }>`
  ${mixins.flex({ direction: 'column', align: 'stretch', justify: 'flex-start' })};
  padding: 13px;
  width: 100%;
  height: auto;
  background: ${getTheme('neutral', '_9')};
  border-radius: 18px;
  transition: 0.2s;

  & + & {
    margin-top: 12px;
  }

  .item-row {
    ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
    width: 100%;
  }

  ${({ $disabled }): ReturnType<typeof css> =>
    $disabled
      ? css`
          .item-row {
            cursor: default;
          }
        `
      : css`
          &:hover {
            background: ${getTheme('neutral', '_7')};
          }

          .item-row {
            cursor: pointer;
          }
        `}

  .logo-wrapper {
    display: inline-flex;
    flex-shrink: 0;
    width: 34px;
    height: 34px;
    margin-right: 12px;
  }

  /* The name takes what the balance leaves; the balance may shrink to 70% of the row. */
  .name-wrapper {
    display: inline-flex;
    flex: 1 1 0;
    min-width: 0;
    margin-right: 8px;
    align-items: center;
    justify-content: space-between;
    min-height: 21px;

    .name {
      display: block;
      min-width: 0;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      ${fonts.body2Bold};
      line-height: 17px;
    }
  }

  .balance-wrapper {
    display: inline-flex;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 70%;
    width: fit-content;
    min-height: 21px;
    line-height: 17px;
    align-items: flex-start;
    justify-content: flex-end;
  }

  /* Priced rows stack two lines per side and match the icon's full height. */
  ${({ $withPrice }): ReturnType<typeof css> | false =>
    !!$withPrice
    && css`
      .name-wrapper {
        flex-direction: column;
        align-items: flex-start;
        justify-content: center;
        gap: 4px;
        min-height: 34px;

        .name {
          display: block;
          ${fonts.body2Bold};
          line-height: 15px;
        }
      }

      .balance-wrapper {
        min-height: 34px;
        align-items: flex-end;
      }
    `}
`;

// Rendered inside the balance cell's amount line, so the USD value above it
// can run to the row's right edge instead of stopping short of the chevron.
export const VestingToggleButton = styled.button<{ $expanded: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 16px;
  height: 15px;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
  color: ${getTheme('neutral', 'a')};

  &:hover {
    color: ${getTheme('neutral', '_1')};
  }

  svg {
    display: block;
    transition: transform 260ms cubic-bezier(0.4, 0, 0.2, 1);
    transform: ${({ $expanded }): string => ($expanded ? 'rotate(180deg)' : 'rotate(0deg)')};
  }

  @media (prefers-reduced-motion: reduce) {
    svg {
      transition: none;
    }
  }
`;
