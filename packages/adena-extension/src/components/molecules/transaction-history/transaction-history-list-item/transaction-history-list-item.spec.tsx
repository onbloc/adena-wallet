import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import TransactionHistoryListItem, {
  TransactionHistoryListItemProps,
} from './transaction-history-list-item';

describe('TransactionHistoryListItem Component', () => {
  it('TransactionHistoryListItem render', () => {
    const args: TransactionHistoryListItemProps = {
      hash: 'hash1',
      logo: 'https://raw.githubusercontent.com/onbloc/gno-token-resource/main/gno-native/images/gnot.svg',
      type: 'TRANSFER',
      status: 'SUCCESS',
      title: 'Send',
      description: 'To: g1n5...123n',
      extraInfo: '',
      amount: {
        value: '-4,000',
        denom: 'GNOT',
      },
      valueType: 'DEFAULT',
      onClickItem: () => {
        return;
      },
    };

    render(
      <JotaiProvider>
        <GlobalPopupStyle />
        <ThemeProvider theme={theme}>
          <TransactionHistoryListItem {...args} />
        </ThemeProvider>
      </JotaiProvider>,
    );
  });

  describe('logo load failure', () => {
    const ACCOUNT_LOGO = 'https://api.example/smlt.svg';
    const CURATED_LOGO = 'https://resource.example/smlt.svg';

    const baseArgs: TransactionHistoryListItemProps = {
      hash: 'hash-logo',
      logo: ACCOUNT_LOGO,
      type: 'TRANSFER',
      status: 'SUCCESS',
      title: 'Send',
      description: 'To: g1n5...123n',
      amount: { value: '-1', denom: 'SMLT' },
      valueType: 'DEFAULT',
      onClickItem: () => undefined,
    };

    const renderItem = (logo: string): ReturnType<typeof render> =>
      render(
        <ThemeProvider theme={theme}>
          <TransactionHistoryListItem {...baseArgs} logo={logo} />
        </ThemeProvider>,
      );

    const logoSrc = (): string | null => screen.getByAltText('logo image').getAttribute('src');

    it('falls back to the unknown icon when the logo fails to load', () => {
      renderItem(ACCOUNT_LOGO);

      fireEvent.error(screen.getByAltText('logo image'));

      expect(logoSrc()).not.toBe(ACCOUNT_LOGO);
    });

    it('requests a new logo URL after the previous one failed', () => {
      const { rerender } = renderItem(ACCOUNT_LOGO);
      fireEvent.error(screen.getByAltText('logo image'));

      rerender(
        <ThemeProvider theme={theme}>
          <TransactionHistoryListItem {...baseArgs} logo={CURATED_LOGO} />
        </ThemeProvider>,
      );

      expect(logoSrc()).toBe(CURATED_LOGO);
    });

    it('keeps the unknown icon while the logo URL that failed is unchanged', () => {
      const { rerender } = renderItem(ACCOUNT_LOGO);
      fireEvent.error(screen.getByAltText('logo image'));

      rerender(
        <ThemeProvider theme={theme}>
          <TransactionHistoryListItem {...baseArgs} logo={ACCOUNT_LOGO} amount={{ value: '-2', denom: 'SMLT' }} />
        </ThemeProvider>,
      );

      expect(logoSrc()).not.toBe(ACCOUNT_LOGO);
    });
  });
});
