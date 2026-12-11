import { parseVestingSchedule } from '@common/utils/vesting-utils';
import { GlobalPopupStyle } from '@styles/global-style';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import { Provider as JotaiProvider } from 'jotai';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import TokenListItem, { TokenListItemProps } from './token-list-item';

const token = {
  tokenId: 'token1',
  logo: 'https://raw.githubusercontent.com/onbloc/gno-token-resource/main/gno-native/images/gnot.svg',
  name: 'Gno.land',
  balanceAmount: {
    value: '240,255.241155',
    denom: 'GNOT',
  },
};

function renderTokenListItem(args: TokenListItemProps): ReturnType<typeof render> {
  return render(
    <JotaiProvider>
      <GlobalPopupStyle />
      <ThemeProvider theme={theme}>
        <TokenListItem {...args} />
      </ThemeProvider>
    </JotaiProvider>,
  );
}

const baseArgs: TokenListItemProps = {
  token,
  completeImageLoading: () => {
    return;
  },
  onClickTokenItem: () => {
    return;
  },
};

describe('TokenListItem Component', () => {
  it('TokenListItem render', () => {
    renderTokenListItem(baseArgs);
  });

  it('leads with the USD value and its 24h change when the token is quoted', () => {
    renderTokenListItem({
      ...baseArgs,
      usdDisplay: true,
      token: { ...token, tokenValue: { usdValue: 2120252.239, change24h: 3.2941 } },
    });

    expect(screen.getByText('$2,120,252.23')).not.toBeNull();
    expect(screen.getByText('+3.29%')).not.toBeNull();
    // The amount renders as integer, decimals and denom pieces.
    expect(screen.getByText('240,255')).not.toBeNull();
    expect(screen.getByText('.241155')).not.toBeNull();
    expect(screen.getByText('GNOT')).not.toBeNull();
  });

  it('shows the USD value without a change rate when the feed has no day-old price', () => {
    renderTokenListItem({
      ...baseArgs,
      usdDisplay: true,
      token: { ...token, tokenValue: { usdValue: 2120252.239, change24h: null } },
    });

    expect(screen.getByText('$2,120,252.23')).not.toBeNull();
    expect(screen.queryByText('0.00%')).toBeNull();
    // The amount renders as integer, decimals and denom pieces.
    expect(screen.getByText('240,255')).not.toBeNull();
    expect(screen.getByText('.241155')).not.toBeNull();
    expect(screen.getByText('GNOT')).not.toBeNull();
  });

  it('keeps the single-line layout while the quoted row is still loading', () => {
    renderTokenListItem({
      ...baseArgs,
      usdDisplay: true,
      token: { ...token, tokenValue: { usdValue: 2120252.239, change24h: 3.2941 } },
      loading: true,
    });

    expect(screen.queryByText('$2,120,252.23')).toBeNull();
    expect(screen.getByLabelText('Loading balance')).not.toBeNull();
  });

  it('keeps the USD layout and reads "-" for an unquoted row in USD display mode', () => {
    renderTokenListItem({ ...baseArgs, usdDisplay: true });

    expect(screen.getByText('-')).not.toBeNull();
    // The amount renders as integer, decimals and denom pieces.
    expect(screen.getByText('240,255')).not.toBeNull();
    expect(screen.getByText('.241155')).not.toBeNull();
    expect(screen.getByText('GNOT')).not.toBeNull();
    expect(screen.queryByText('0.00%')).toBeNull();
  });

  it('keeps the balance-only layout while USD display mode is off', () => {
    renderTokenListItem({
      ...baseArgs,
      token: { ...token, tokenValue: { usdValue: 2120252.239, change24h: 3.2941 } },
    });

    expect(screen.queryByText('$2,120,252.23')).toBeNull();
    expect(screen.queryByText('+3.29%')).toBeNull();
  });

  describe('vesting', () => {
    const schedule = parseVestingSchedule({
      original_vesting: '106560000000ugnot',
      start_time: '1789225200',
      end_time: '1852383600',
    });
    const vestingToken = {
      ...token,
      vesting: schedule ? { schedule, coins: '110294549738ugnot' } : null,
    };

    it('shows no expander for an account without a grant', () => {
      renderTokenListItem(baseArgs);

      expect(screen.queryByLabelText('Show vesting details')).toBeNull();
    });

    it('reveals the expander when the row carries a schedule', () => {
      renderTokenListItem({ ...baseArgs, token: vestingToken });

      expect(screen.getByLabelText('Show vesting details')).not.toBeNull();
    });

    it('reports the toggle without navigating into token details', () => {
      const onClickTokenItem = vi.fn();
      const onToggleVesting = vi.fn();
      renderTokenListItem({
        ...baseArgs,
        token: vestingToken,
        onClickTokenItem,
        onToggleVesting,
      });

      fireEvent.click(screen.getByLabelText('Show vesting details'));

      expect(onClickTokenItem).not.toHaveBeenCalled();
      expect(onToggleVesting).toHaveBeenCalledWith(vestingToken.tokenId);
    });

    // The screen owns the open panel, so the label follows the prop.
    it('reflects the expanded state supplied by the screen', () => {
      renderTokenListItem({ ...baseArgs, token: vestingToken, vestingExpanded: true });

      expect(screen.getByLabelText('Hide vesting details')).not.toBeNull();
    });

    // A row whose balance failed to load has nothing to break down.
    it('hides the expander while the row is loading or errored', () => {
      const { rerender } = renderTokenListItem({
        ...baseArgs,
        token: vestingToken,
        loading: true,
      });
      expect(screen.queryByLabelText('Show vesting details')).toBeNull();

      rerender(
        <JotaiProvider>
          <GlobalPopupStyle />
          <ThemeProvider theme={theme}>
            <TokenListItem {...baseArgs} token={vestingToken} error />
          </ThemeProvider>
        </JotaiProvider>,
      );
      expect(screen.queryByLabelText('Show vesting details')).toBeNull();
    });
  });
});
