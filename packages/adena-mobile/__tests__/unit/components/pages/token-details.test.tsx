import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { TokenDetailsPage, TokenDetailsPageProps } from '../../../../src/components/pages';
import { anchorPopovers } from '../../../helpers/popover';
import { renderPage } from './render-page';

type Range = '1D' | '1W' | '1M';

const ABOUT = 'Gno.land is a smart contract platform. It runs Gno, an interpreted Go, so contracts read like ordinary Go programs. Packages and realms are stored on chain and can import each other.';

const props = (overrides: Partial<TokenDetailsPageProps<Range>> = {}): TokenDetailsPageProps<Range> => ({
  asset: { key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', quantity: '1,234.5', value: '$12.00', trend: 'neutral', loading: false },
  about: ABOUT,
  market: {
    priceLabel: '$1.23',
    changeLabel: '+2.0%',
    changeColor: 'success',
    chart: [1, 2, 3],
    loading: false,
  },
  ranges: ['1D', '1W', '1M'],
  range: '1D',
  onRangeChange: jest.fn(),
  balanceValueLabel: '$1,518.43',
  refreshing: false,
  onRefresh: jest.fn(),
  onSend: jest.fn(),
  onReceive: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('TokenDetailsPage', () => {
  it('renders market data, the full About text and reports every action', async () => {
    const page = props();

    await renderPage(<TokenDetailsPage {...page} />);

    expect(screen.getByText('$1.23')).toBeTruthy();
    expect(screen.getByText('+2.0%')).toBeTruthy();
    expect(screen.getByText('$1,518.43')).toBeTruthy();
    expect(screen.getByText('About Gno.land')).toBeTruthy();
    // Shown in full: no line clamp and no Read more toggle.
    expect(screen.getByText(ABOUT).props.numberOfLines).toBeUndefined();
    expect(screen.queryByText('Read more')).toBeNull();

    for (const section of ['Stats', 'Links', 'Activity']) {
      expect(screen.queryByText(section)).toBeNull();
    }

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await fireEvent.press(screen.getByRole('tab', { name: '1W' }));
    await fireEvent.press(screen.getByTestId('token-send'));
    await fireEvent.press(screen.getByTestId('token-receive'));

    expect(page.onBack).toHaveBeenCalledTimes(1);
    expect(page.onRangeChange).toHaveBeenCalledWith('1W');
    expect(page.onSend).toHaveBeenCalledTimes(1);
    expect(page.onReceive).toHaveBeenCalledTimes(1);
  });

  it('offers Send, Share and Hide token in the menu', async () => {
    const page = props({ onShare: jest.fn(), hidden: false, onToggleHidden: jest.fn() });

    await renderPage(<TokenDetailsPage {...page} />);
    anchorPopovers();

    await fireEvent.press(screen.getByTestId('token-menu'));
    expect(screen.getAllByRole('menuitem').map(item => item.props.testID)).toEqual(['token-menu-send', 'token-menu-share', 'token-menu-hide']);
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Share' }));
    expect(page.onShare).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('token-menu'));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Hide token' }));
    expect(page.onToggleHidden).toHaveBeenCalledTimes(1);
  });

  it('falls back to placeholders when market data and optional sections are missing', async () => {
    const page = props({
      asset: { key: 'x', symbol: 'TKN', name: 'A very long token name that keeps going and going', trend: 'neutral', loading: true },
      about: undefined,
      balanceValueLabel: undefined,
      market: { changeColor: 'secondary', chart: [], loading: false },
    });

    await renderPage(<TokenDetailsPage {...page} />);

    expect(screen.getAllByText('–')).toHaveLength(2);
    expect(screen.queryByText(/^About/)).toBeNull();
  });

  it('shows the empty label instead of a chart when there is no history', async () => {
    const page = props();

    await renderPage(<TokenDetailsPage {...page} market={{ ...page.market, chart: [], loading: false, emptyLabel: 'Price history is not available on this network' }} />);

    expect(screen.getByText('Price history is not available on this network')).toBeTruthy();
  });
});
