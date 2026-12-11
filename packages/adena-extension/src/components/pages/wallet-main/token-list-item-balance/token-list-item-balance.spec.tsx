import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import TokenListItemBalance, { TokenListItemBalanceProps } from './token-list-item-balance';

function renderBalance(props: TokenListItemBalanceProps): ReturnType<typeof render> {
  return render(
    <JotaiProvider>
      <GlobalPopupStyle />
      <ThemeProvider theme={theme}>
        <TokenListItemBalance {...props} />
      </ThemeProvider>
    </JotaiProvider>,
  );
}

describe('TokenListItemBalance Component', () => {
  it('renders amount when loaded', () => {
    renderBalance({
      amount: { value: '240,255.241155', denom: 'GNOT' },
    });
  });

  it('renders skeleton when loading', () => {
    renderBalance({
      amount: { value: '', denom: '' },
      loading: true,
    });

    expect(screen.getByLabelText('Loading balance')).not.toBeNull();
  });

  it('renders warning icon when error', () => {
    renderBalance({
      amount: { value: '', denom: '' },
      error: true,
    });

    expect(screen.getByLabelText('Failed to load balance')).not.toBeNull();
  });

  it('leads with the USD value and demotes the balance when quoted', () => {
    renderBalance({
      amount: { value: '640,315.512321', denom: 'PHOTON' },
      usdDisplay: true,
      tokenValue: { usdValue: 2120252.239, change24h: 3.29 },
    });

    expect(screen.getByText('$2,120,252.23')).not.toBeNull();
    // The amount renders as integer, decimals and denom pieces.
    expect(screen.getByText('640,315')).not.toBeNull();
    expect(screen.getByText('.512321')).not.toBeNull();
    expect(screen.getByText('PHOTON')).not.toBeNull();
  });

  it('reads "-" in USD display mode when the token has no quote', () => {
    renderBalance({
      amount: { value: '640,315.512321', denom: 'PHOTON' },
      usdDisplay: true,
    });

    expect(screen.getByText('-')).not.toBeNull();
    // The amount renders as integer, decimals and denom pieces.
    expect(screen.getByText('640,315')).not.toBeNull();
    expect(screen.getByText('.512321')).not.toBeNull();
    expect(screen.getByText('PHOTON')).not.toBeNull();
  });

  // The affordance belongs on the amount line so the USD value above it keeps
  // the row's full width and lines up with the rows that have none.
  it('renders the trailing affordance beside the amount in both layouts', () => {
    const trailing = <button aria-label='Show vesting details' />;

    const priced = renderBalance({
      amount: { value: '1,304,659.432987', denom: 'GNOT' },
      usdDisplay: true,
      tokenValue: { usdValue: 1234.5, change24h: 0 },
      locked: true,
      trailing,
    });

    const pricedLine = screen.getByLabelText('Show vesting details').parentElement;
    expect(pricedLine?.textContent).toContain('1,304,659.432987GNOT');
    expect(pricedLine?.textContent).not.toContain('$1,234.50');

    priced.unmount();

    renderBalance({
      amount: { value: '1,304,659.432987', denom: 'GNOT' },
      locked: true,
      trailing,
    });

    expect(screen.getByLabelText('Show vesting details').parentElement?.textContent).toContain(
      'GNOT',
    );
  });

  it('prefers error over loading when both flags are set', () => {
    renderBalance({
      amount: { value: '', denom: '' },
      loading: true,
      error: true,
    });

    expect(screen.getAllByLabelText('Failed to load balance').length).toBeGreaterThan(0);
    expect(screen.queryByLabelText('Loading balance')).toBeNull();
  });
});
