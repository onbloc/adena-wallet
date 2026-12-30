import { createGlobalStyle, css } from 'styled-components';

import mixins from './mixins';
import { fonts } from './theme';

/** Hides a scrollbar in every engine; Gecko ignores ::-webkit-scrollbar. */
const hiddenScrollbar = css`
  scrollbar-width: none;

  ::-webkit-scrollbar {
    width: 0;
  }

  ::-webkit-scrollbar-track {
    background-color: transparent;
  }
`;

export const GlobalWebStyle = createGlobalStyle`
  * {
    font-family: Inter, sans-serif;
    box-sizing: border-box;
  }

  html,
  body,
  #web {
    min-height: 100vh;
  }

  html {
    background: black;
  }
  body {
    margin: 0;
    background: radial-gradient(100% 100% at 50% 0%, rgba(16, 18, 20, 0.00) 48.83%, rgba(0, 89, 255, 0.24) 100%);
    overflow: auto;
  }

  /* Gecko has no ::-webkit- spin-button, so drop the steppers the standard way. */
  input[type='number'] {
    appearance: textfield;
    -moz-appearance: textfield;
  }

  input[type='number']::-webkit-inner-spin-button,
  input[type='number']::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
`;

export const GlobalPopupStyle = createGlobalStyle<{ $pinPanelSize?: boolean; $sidePanel?: boolean; $tab?: boolean }>`
  html, body {
    ${({ $pinPanelSize }): ReturnType<typeof css> =>
      $pinPanelSize
        ? css`
            /* Firefox measures the panel from the document, so a percentage
               height is circular there. Pin it and scroll inside instead. */
            width: 360px;
            height: 540px;
          `
        : css`
            width: 100%;
            height: 100%;
          `}
    /* The side panel can be dragged narrower than the popup; mirrored in sidepanel.html. */
    min-width: ${({ $sidePanel }): string => ($sidePanel ? '320px' : '360px')};
    min-height: 540px;
    padding: 0;
    margin: 0;
    font-family: "Inter", sans-serif;
    color: #ffffff;
    position: relative;
    background-color: #212128;
    overflow-y: auto;
    scroll-behavior: auto;
  };

  #popup {
    ${mixins.flex({ align: 'normal', justify: 'normal' })};
    position: relative;
    width: 100%;
    height: 100%;
    /* The header is position: fixed so it never drifts during scroll or
       overscroll. Reserve its 50px slot here so flex children (main,
       routes) start below it instead of overlapping. */
    padding-top: 50px;
  };

  /* As a page of its own the wallet keeps a column in the middle. What is fixed to the
     window reads the same inset. */
  ${({ $tab }): ReturnType<typeof css> | false => !!$tab && css`
    :root {
      --adena-page-inset: max(0px, calc(50% - 240px));
    }
    #popup {
      max-width: 480px;
      margin: 0 auto;
    }
  `}
  main {
    position: relative;
    width: 100%;
    height: 100%;
    min-width: ${({ $sidePanel }): string => ($sidePanel ? '320px' : '360px')};
    min-height: 540px;
    min-height: 492px;
    height: 100%;
    padding: 0px 20px 24px;
  };

  * {
    box-sizing: border-box;
    font: inherit;
    color: inherit;
  };

  a {
    text-decoration: none;
  };

  button {
    background: none;
    padding: 0;
    border: none;
    cursor: pointer;
    outline: none;
    &:disabled {
      cursor: default;
    };
  };

  input, textarea {
    background: none; border: none; outline: none;
    &[type="password"]{
      ::placeholder {
        letter-spacing: normal;
      }
    };
  };

  /* Gecko has no ::-webkit- spin-button, so drop the steppers the standard way. */
  input[type="number"] {
    appearance: textfield;
    -moz-appearance: textfield;
  };

  input[type="number"]::-webkit-inner-spin-button,
  input[type="number"]::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  };

  /* Matches the universal reach of the ::-webkit-scrollbar rule. Components that
     want a visible scrollbar set scrollbar-width on their class, outranking this. */
  * {
    scrollbar-width: none;
  };

  ${hiddenScrollbar};

  html, body, div, span, h1, h2, h3, h4, h5, h6, p, a, em, img, small, b, u, i, ul, li, dl, dd, dt, form, label, footer, header, nav, section, input, textarea {
    margin: 0;
    padding: 0;
    border: 0;
    outline: none;
    list-style: none;
  };

  h1 {
    ${fonts.header1}
  }

  h2 {
    ${fonts.header2}
  }

  h3 {
    ${fonts.header3}
  }

  h4 {
    ${fonts.header4}
  }

  h5 {
    ${fonts.header5}
  }

  h6 {
    ${fonts.header6}
  }

  h7 {
    ${fonts.header7}
  }

`;
