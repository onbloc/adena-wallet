import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { SearchPage, SearchPageProps, TopTokensView } from '../../../../src/components/pages';
import { Trend } from '../../../../src/components/view-models';
import { renderPage } from './render-page';

const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const topTokens = (overrides: Partial<TopTokensView> = {}): TopTokensView => ({
  supported: true,
  loading: false,
  items: [
    { key: 'ugnot', name: 'Gno.land', symbol: 'GNOT', localIcon: 'gnot', caption: '$1.02M Vol', price: '$1.24', change: '▲ 0.83%', trend: Trend.POSITIVE },
    { key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', caption: 'GNS', price: '$0.3851', change: '▼ 1.93%', trend: Trend.NEGATIVE },
  ],
  ...overrides,
});

const props = (overrides: Partial<SearchPageProps> = {}): SearchPageProps => ({
  query: 'gn',
  onChangeQuery: jest.fn(),
  searching: true,
  tokens: [{ key: 'token:1', name: 'Gno.land', symbol: 'GNOT', localIcon: 'gnot', caption: 'GNOT' }],
  wallets: [{ key: 'account:1', address, caption: 'Account' }],
  collections: [{ key: 'col', name: 'Gnome Punks', imageUri: null, imageLoading: false }],
  topTokens: topTokens(),
  favoriteTokens: [],
  onOpenFavoriteToken: jest.fn(),
  onOpenToken: jest.fn(),
  onOpenWallet: jest.fn(),
  onOpenCollection: jest.fn(),
  onOpenTopToken: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('SearchPage', () => {
  it('groups results as Tokens, NFT Collections and Wallets and reports every action', async () => {
    const page = props();

    await renderPage(<SearchPage {...page} />);

    expect(screen.getAllByRole('header').map(header => header.props.children)).toEqual(['Tokens', 'NFT Collections', 'Wallets']);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    // With text in the field only its clear button shows.
    expect(screen.queryByRole('button', { name: 'Close search' })).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Search tokens, NFTs, and wallets'), 'gno');
    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gno.land, GNOT' }));
    await fireEvent.press(screen.getByRole('button', { name: 'g1jg8m...fvsqf5, Account' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome Punks' }));

    expect(page.onChangeQuery).toHaveBeenNthCalledWith(1, 'gno');
    expect(page.onChangeQuery).toHaveBeenNthCalledWith(2, '');
    expect(page.onOpenToken).toHaveBeenCalledWith('token:1');
    expect(page.onOpenWallet).toHaveBeenCalledWith('account:1');
    expect(page.onOpenCollection).toHaveBeenCalledWith('col');
  });

  it('shows a resolved username as a wallet row with its shortened address', async () => {
    const page = props({ tokens: [], collections: [], wallets: [{ key: 'user:gnome', address, caption: 'Account', username: 'gnome' }] });

    await renderPage(<SearchPage {...page} />);

    expect(screen.getByText('gnome')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('search-username-result'));
    expect(page.onOpenWallet).toHaveBeenCalledWith('user:gnome');
  });

  it('lists the top tokens by volume before searching and closes from the empty field', async () => {
    const page = props({ query: '', searching: false });

    await renderPage(<SearchPage {...page} />);

    expect(screen.getByText('Top tokens')).toBeTruthy();
    expect(screen.getByText('Volume')).toBeTruthy();
    expect(screen.getByText('▲ 0.83%')).toBeTruthy();
    expect(screen.getByText('▼ 1.93%')).toBeTruthy();
    expect(screen.getByText('$1.02M Vol')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    await fireEvent.press(screen.getByText('Gnoswap'));
    await fireEvent.press(screen.getByRole('button', { name: 'Close search' }));

    expect(page.onOpenTopToken).toHaveBeenCalledWith('gno.land/r/gnoswap/gns.GNS');
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('shows loading, error and empty top tokens', async () => {
    const { rerender } = await renderPage(<SearchPage {...props({ query: '', searching: false, topTokens: topTokens({ loading: true, items: [] }) })} />);

    expect(screen.getByLabelText('Loading top tokens').props.accessibilityState).toEqual({ busy: true });

    await rerender(<SearchPage {...props({ query: '', searching: false, topTokens: topTokens({ error: 'DEX down', items: [] }) })} />);
    expect(screen.getByText('Unable to load top tokens')).toBeTruthy();

    await rerender(<SearchPage {...props({ query: '', searching: false, topTokens: topTokens({ items: [] }) })} />);
    expect(screen.getByText('No token trading data yet')).toBeTruthy();
  });

  it('shows a hint when the network has no trading data and an empty state without results', async () => {
    const { rerender } = await renderPage(<SearchPage {...props({ query: '', searching: false, topTokens: topTokens({ supported: false }) })} />);

    expect(screen.getByText('Search tokens and wallets')).toBeTruthy();
    expect(screen.queryByText('Top tokens')).toBeNull();

    await rerender(<SearchPage {...props({ query: ' zzz ', tokens: [], wallets: [], collections: [] })} />);
    expect(screen.getByText('No results for "zzz"')).toBeTruthy();
  });

  it('lists favorite tokens above the top tokens while the query is empty', async () => {
    const page = props({
      query: '',
      searching: false,
      favoriteTokens: [{ key: 'ugnot', symbol: 'GNOT', price: '$1.24', change: '▼ 0.10%', trend: Trend.NEGATIVE }],
    });

    await renderPage(<SearchPage {...page} />);

    const favorite = screen.getByText('Favorite tokens');
    const top = screen.getByText('Top tokens');
    const tree = JSON.stringify(screen.toJSON());

    expect(tree.indexOf('Favorite tokens')).toBeLessThan(tree.indexOf('Top tokens'));
    expect(favorite).toBeTruthy();
    expect(top).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'GNOT, $1.24, ▼ 0.10%' }));
    expect(page.onOpenFavoriteToken).toHaveBeenCalledWith('ugnot');
  });

  it('hides the favorites section without favorites and while searching', async () => {
    await renderPage(<SearchPage {...props({ query: '', searching: false })} />);
    expect(screen.queryByText('Favorite tokens')).toBeNull();

    await renderPage(<SearchPage {...props({ favoriteTokens: [{ key: 'ugnot', symbol: 'GNOT', trend: Trend.NEUTRAL }] })} />);
    expect(screen.queryByText('Favorite tokens')).toBeNull();
  });

  it('warns that the remote search failed instead of claiming there are no results, with a retry', async () => {
    const onRetryRemote = jest.fn();

    await renderPage(<SearchPage {...props({ tokens: [], wallets: [], collections: [], remoteFailed: true, onRetryRemote })} />);

    expect(screen.getByText('Couldn’t search all tokens')).toBeTruthy();
    expect(screen.queryByText(/No results for/)).toBeNull();
    await fireEvent.press(screen.getByTestId('search-retry'));
    expect(onRetryRemote).toHaveBeenCalledTimes(1);
  });
});
