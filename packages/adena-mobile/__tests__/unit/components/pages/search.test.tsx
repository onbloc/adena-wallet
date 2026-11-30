import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { SearchExploreView, SearchPage, SearchPageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const emptySection = { items: [], loading: false };

const explore = (overrides: Partial<SearchExploreView> = {}): SearchExploreView => ({
  supported: true,
  tab: 'tokens',
  newlyAdded: { items: [{ key: 'gno.land/r/demo/foo.FOO', name: 'Foo', symbol: 'FOO', caption: 'FOO · Not added', value: '3d ago' }], loading: false },
  mostActive: { items: [{ key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', caption: 'GNS · +15.5%', value: '119 transfers' }], loading: false },
  justMinted: { items: [{ key: 'mint:c:1', name: 'GNOSWAP NFT #1', caption: 'gno.land/r/gnoswap/gnft', value: '1h ago', imageUri: null, imageLoading: false }], loading: false },
  rising: { items: [{ key: 'c', name: 'GNOSWAP NFT', caption: '+1 mint · 2 transfers', imageLoading: false }], loading: false },
  ...overrides,
});

const props = (overrides: Partial<SearchPageProps> = {}): SearchPageProps => ({
  query: 'gn',
  onChangeQuery: jest.fn(),
  searching: true,
  tokens: [{ key: 'token:1', name: 'Gno.land', symbol: 'GNOT', localIcon: 'gnot', caption: 'GNOT' }],
  wallets: [{ key: 'account:1', address, caption: 'Account' }],
  collections: [{ key: 'col', name: 'Gnome Punks', caption: 'Gno.land · NFT collection', imageUri: null, imageLoading: false }],
  explore: explore(),
  onExploreTabChange: jest.fn(),
  onOpenToken: jest.fn(),
  onOpenWallet: jest.fn(),
  onOpenCollection: jest.fn(),
  onOpenExploreToken: jest.fn(),
  onOpenExploreCollection: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('SearchPage', () => {
  it('renders grouped results and reports every action', async () => {
    const page = props();

    await renderPage(<SearchPage {...page} />);

    expect(screen.getByText('Tokens')).toBeTruthy();
    expect(screen.getByText('Accounts')).toBeTruthy();
    expect(screen.getByText('NFT collections')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Tokens, collections or address'), 'gno');
    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gno.land, GNOT' }));
    await fireEvent.press(screen.getByRole('button', { name: 'g1jg8m...fvsqf5, Account' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome Punks, Gno.land · NFT collection' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    expect(page.onChangeQuery).toHaveBeenNthCalledWith(1, 'gno');
    expect(page.onChangeQuery).toHaveBeenNthCalledWith(2, '');
    expect(page.onOpenToken).toHaveBeenCalledWith('token:1');
    expect(page.onOpenWallet).toHaveBeenCalledWith('account:1');
    expect(page.onOpenCollection).toHaveBeenCalledWith('col');
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('shows the token highlights before searching', async () => {
    const page = props({ query: '', searching: false });

    await renderPage(<SearchPage {...page} />);

    const headers = screen.getAllByRole('header').map(header => header.props.children);

    expect(headers.indexOf('Most active · 24h')).toBeLessThan(headers.indexOf('Newly added'));
    expect(screen.queryByText('Just minted')).toBeNull();
    await fireEvent.press(screen.getByText('Foo'));
    await fireEvent.press(screen.getByRole('tab', { name: 'NFTs' }));

    expect(page.onOpenExploreToken).toHaveBeenCalledWith('gno.land/r/demo/foo.FOO');
    expect(page.onExploreTabChange).toHaveBeenCalledWith('nfts');
  });

  it('shows a rising collection with its curated logo instead of initials', async () => {
    const rising = { items: [{ key: 'c', name: 'Logo Club', caption: '+1 mint · 2 transfers', imageLoading: false, logoUrl: 'https://resource.test/logo.png' }], loading: false };
    const { container } = await renderPage(<SearchPage {...props({ query: '', searching: false, explore: explore({ tab: 'nfts', rising }) })} />);

    expect(container.queryAll(node => node.type === 'Image' && (node.props.source as { uri?: string })?.uri === 'https://resource.test/logo.png')).toHaveLength(1);
    expect(screen.queryByText('LC')).toBeNull();
  });

  it('shows the NFT highlights on the NFTs tab', async () => {
    const page = props({ query: '', searching: false, explore: explore({ tab: 'nfts', rising: emptySection }) });

    await renderPage(<SearchPage {...page} />);

    const headers = screen.getAllByRole('header').map(header => header.props.children);

    expect(headers.indexOf('Rising · 24h')).toBeLessThan(headers.indexOf('Just minted'));
    expect(screen.getByText('No collection activity in the last 24h')).toBeTruthy();
    await fireEvent.press(screen.getByText('GNOSWAP NFT #1'));

    expect(page.onOpenExploreCollection).toHaveBeenCalledWith('mint:c:1');
  });

  it('shows a hint when the network has no highlights and an empty state without results', async () => {
    const { rerender } = await renderPage(<SearchPage {...props({ query: '', searching: false, explore: explore({ supported: false }) })} />);

    expect(screen.getByText('Search tokens and accounts')).toBeTruthy();
    expect(screen.queryByText('Newly added')).toBeNull();

    await rerender(<SearchPage {...props({ query: ' zzz ', tokens: [], wallets: [], collections: [] })} />);
    expect(screen.getByText('No results for "zzz"')).toBeTruthy();
  });
});
