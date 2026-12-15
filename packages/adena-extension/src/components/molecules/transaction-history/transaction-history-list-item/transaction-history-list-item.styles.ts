import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import styled from 'styled-components';

export const TransactionHistoryListItemWrapper = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'normal' })};
  width: 100%;
  height: 60px;
  padding: 12px 14px;
  background-color: ${getTheme('neutral', '_7')};
  border-radius: 18px;
  cursor: pointer;
  transition: 0.2s;

  &:hover {
    background-color: ${getTheme('neutral', 'b')};
  }

  & + & {
    margin-top: 12px;
  }

  .logo-wrapper {
    position: relative;
    display: flex;
    flex-shrink: 0;
    width: 34px;
    height: 34px;

    .logo {
      width: 100%;
      height: 100%;
      border-radius: 8px;
    }

    .badge {
      position: absolute;
      width: 12px;
      height: 12px;
      right: 0;
      bottom: 0;
    }
  }

  .title-wrapper {
    ${mixins.flex({ align: 'flex-start' })};
    width: 100%;
    min-width: 0;
    margin: 0 12px;

    .title {
      display: inline-flex;
      align-items: center;
      ${fonts.body3Bold};
      line-height: 18px;

      &.extend {
        ${fonts.body2Bold};
      }

      .info {
        max-width: 110px;
        text-overflow: ellipsis;
        white-space: nowrap;
        overflow: hidden;
      }

      .extra-info {
        ${fonts.body4Bold};
        margin-left: 5px;
      }
    }

    .description {
      ${fonts.body3Reg};
      color: ${getTheme('neutral', 'a')};
      line-height: 18px;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  /* One line: the integer stays whole; the decimals, then the symbol, end in an ellipsis. */
  .value-wrapper {
    ${mixins.flex({ align: 'flex-end' })};
    width: fit-content;
    min-width: 0;
    max-width: 150px;
    flex-shrink: 0;
    overflow: hidden;
    white-space: nowrap;

    & > div {
      flex-wrap: nowrap;
    }

    .value.integer {
      flex: none;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Keep room for an ellipsis so cut decimals never read as a whole number. */
    .value.decimal:not(:empty) {
      min-width: 0.8em;
    }

    .denom-wrapper {
      flex: 0 1 auto;
      min-width: 0;

      .denom {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    }

    .value.more,
    .value.grc721 {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .value.more {
      ${fonts.body2Reg};
    }

    &.active div * {
      color: ${getTheme('green', '_5')};
    }

    &.blur div *,
    &.unresolved div * {
      color: ${getTheme('neutral', 'a')};
    }
  }
`;
