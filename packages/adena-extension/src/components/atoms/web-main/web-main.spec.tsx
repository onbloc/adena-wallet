import { GlobalWebStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { render } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { WebMain } from '.';

describe('WebMain Component', () => {
  it('WebMain render', () => {
    render(
      <JotaiProvider>
        <GlobalWebStyle />
        <ThemeProvider theme={theme}>
          <WebMain>Web Main</WebMain>
        </ThemeProvider>
      </JotaiProvider>,
    );
  });

  const renderMain = (props: React.ComponentProps<typeof WebMain>): HTMLElement =>
    render(
      <ThemeProvider theme={theme}>
        <WebMain {...props}>Web Main</WebMain>
      </ThemeProvider>,
    ).getByText('Web Main');

  it('keeps centered content clear of the header when bottom spacing is added', () => {
    const main = renderMain({ spacing: null, bottomSpacing: 96 });

    expect(getComputedStyle(main).paddingBottom).toBe('96px');
    expect(getComputedStyle(main).paddingTop).toBe('96px');
  });

  it('leaves the top spacing of a top-aligned page alone', () => {
    const main = renderMain({ spacing: 272, bottomSpacing: 96 });

    expect(getComputedStyle(main).paddingBottom).toBe('96px');
    expect(getComputedStyle(main).paddingTop).toBe('192px');
  });
});
