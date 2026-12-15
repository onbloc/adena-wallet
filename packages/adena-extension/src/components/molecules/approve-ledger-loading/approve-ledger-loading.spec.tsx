import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import { ApproveLedgerLoading, ApproveLedgerLoadingProps } from '.';

describe('ApproveLedgerLoading Component', () => {
  it('ApproveLedgerLoading render', () => {
    const args: ApproveLedgerLoadingProps = {
      document: null,
      onClickCancel: () => {
        return;
      },
    };

    render(
      <JotaiProvider>
        <GlobalPopupStyle />
        <ThemeProvider theme={theme}>
          <ApproveLedgerLoading {...args} />
        </ThemeProvider>
      </JotaiProvider>,
    );
  });

  it('offers Cancel while waiting for the device', () => {
    renderLoading({ document: null, onClickCancel: vi.fn() });

    expect(screen.getByText('Cancel')).toBeTruthy();
  });

  it('hides Cancel once the transaction is being broadcast', () => {
    renderLoading({ document: null, broadcasting: true, onClickCancel: vi.fn() });

    expect(screen.queryByText('Cancel')).toBeNull();
  });
});

const renderLoading = (args: ApproveLedgerLoadingProps): void => {
  render(
    <JotaiProvider>
      <GlobalPopupStyle />
      <ThemeProvider theme={theme}>
        <ApproveLedgerLoading {...args} />
      </ThemeProvider>
    </JotaiProvider>,
  );
};
