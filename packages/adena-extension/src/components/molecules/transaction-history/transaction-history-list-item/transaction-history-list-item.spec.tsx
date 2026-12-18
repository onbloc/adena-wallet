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

  describe('unresolved amount', () => {
    const args: TransactionHistoryListItemProps = {
      hash: 'hash-unresolved',
      logo: '',
      type: 'TRANSFER',
      status: 'SUCCESS',
      title: 'Receive',
      amount: { value: '+1000000', denom: 'TST' },
      valueType: 'ACTIVE',
      onClickItem: () => undefined,
    };

    const valueWrapper = (container: HTMLElement): Element | null =>
      container.querySelector('.value-wrapper');

    it('marks the amount unresolved so the value and symbol render greyed out', () => {
      const { container } = render(
        <ThemeProvider theme={theme}>
          <TransactionHistoryListItem {...args} amountUnresolved />
        </ThemeProvider>,
      );

      expect(valueWrapper(container)?.classList.contains('unresolved')).toBe(true);
      // The base-unit value and the symbol are still shown.
      expect(screen.getByText('TST')).not.toBeNull();
    });

    it('leaves a resolved amount in its normal colour', () => {
      const { container } = render(
        <ThemeProvider theme={theme}>
          <TransactionHistoryListItem {...args} amount={{ value: '+1', denom: 'TST' }} />
        </ThemeProvider>,
      );

      expect(valueWrapper(container)?.classList.contains('unresolved')).toBe(false);
      expect(valueWrapper(container)?.classList.contains('active')).toBe(true);
    });
  });
});
