import { act, fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { WalletHomePage, WalletHomePageProps } from '../../../../src/components/pages';
import { AmountTone, Trend } from '../../../../src/components/view-models';
import { darkColors } from '../../../../src/theme';
import { anchorPopovers } from '../../../helpers/popover';
import { renderPage, wrapPage } from './render-page';

type Node = { parent: Node | null; props: { refreshControl?: { props: { onRefresh: () => void } } } };

const refreshControlOf = (start: Node): { onRefresh: () => void } => {
  let node: Node | null = start;

  while (node && !node.props.refreshControl) {
    node = node.parent;
  }

  return node!.props.refreshControl!.props;
};

const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const props = (overrides: Partial<WalletHomePageProps> = {}): WalletHomePageProps => ({
  accountName: 'Adena wallet',
  address,
  networkName: 'Mainnet',
  isTestnet: false,
  headline: '$1,234.50',
  headlineCaption: '▲ $12.00 (0.98%)',
  headlineCaptionColor: 'success',
  headlineLoading: false,
  assets: [
    { key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', quantity: '1,234.5 GNOT', value: '$1,234.50', change: '+1.2%', trend: Trend.POSITIVE, loading: false },
    { key: 'gns', symbol: 'GNS', name: 'Gnoswap', quantity: '0 GNS', value: '$0.00', trend: Trend.NEUTRAL, loading: false },
  ],
  collections: [
    { key: 'col-1', title: 'Gnopher', subtitle: '3 items', imageUri: 'https://example.com/a.png', imageLoading: false },
    { key: 'col-2', title: 'Untitled', imageUri: null, imageLoading: true },
  ],
  nftSupported: true,
  nftLoading: false,
  tab: 'tokens',
  refreshing: false,
  onRefresh: jest.fn(),
  onTabChange: jest.fn(),
  onCopyAddress: jest.fn(),
  onOpenAccounts: jest.fn(),
  onOpenSettings: jest.fn(),
  onScan: jest.fn(),
  onOpenToken: jest.fn(),
  onOpenCollection: jest.fn(),
  onManageTokens: jest.fn(),
  onManageNfts: jest.fn(),
  onSend: jest.fn(),
  onReceive: jest.fn(),
  activity: {
    sections: [{
      title: 'Today',
      items: [{ key: 'tx-1', title: 'Sent', summary: '5 GNOT to g1jg8m...fvsqf5', amountLabel: '-5 GNOT', timeLabel: '1m', tone: AmountTone.DEFAULT, failed: false, icon: 'send' }],
    }],
    loading: false,
    supported: true,
    hasMore: true,
    loadingMore: false,
    onLoadMore: jest.fn(),
    onOpen: jest.fn(),
  },
  ...overrides,
});

describe('WalletHomePage', () => {
  it('renders the tokens tab and reports every header and token action', async () => {
    const page = props();

    await renderPage(<WalletHomePage {...page} />);

    expect(screen.queryByText('Mainnet')).toBeNull();
    expect(screen.getByText('+1.2%')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    // The address itself copies; no copy glyph beside it.
    expect(screen.getByRole('button', { name: 'Copy address' }).children).toHaveLength(1);
    expect(screen.queryByText('Unable to load balances')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Switch account' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Scan' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Settings' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Receive' }));
    await fireEvent.press(screen.getByText('Gno.land'));
    await fireEvent.press(screen.getByText('Gnoswap'));
    await fireEvent.press(screen.getByRole('button', { name: 'Manage tokens' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'NFTs' }));
    await act(() => refreshControlOf(screen.getByText('+1.2%')).onRefresh());

    expect(page.onOpenAccounts).toHaveBeenCalledTimes(1);
    expect(page.onScan).toHaveBeenCalledTimes(1);
    expect(page.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(page.onCopyAddress).toHaveBeenCalledTimes(1);
    expect(page.onSend).toHaveBeenCalledTimes(1);
    expect(page.onReceive).toHaveBeenCalledTimes(1);
    expect(page.onOpenToken).toHaveBeenNthCalledWith(1, 'ugnot');
    expect(page.onOpenToken).toHaveBeenNthCalledWith(2, 'gns');
    expect(page.onManageTokens).toHaveBeenCalledTimes(1);
    expect(page.onTabChange).toHaveBeenCalledWith('nfts');
    expect(page.onRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Manage NFTs' })).toBeNull();
  });

  it('offers Tokens, NFTs and Activity tabs and lists activity with paging on the Activity tab', async () => {
    const page = props({ tab: 'activity' });

    await renderPage(<WalletHomePage {...page} />);

    expect(screen.getAllByRole('tab').map(tab => tab.props.accessibilityState.selected)).toEqual([false, false, true]);
    expect(screen.queryByText('1,234.5 GNOT')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage tokens' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: /^Sent/ }));
    await fireEvent.press(screen.getByRole('button', { name: 'Load more' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'Tokens' }));

    expect(page.activity.onOpen).toHaveBeenCalledWith('tx-1');
    expect(page.activity.onLoadMore).toHaveBeenCalledTimes(1);
    expect(page.onTabChange).toHaveBeenCalledWith('tokens');
  });

  it('draws the day series on the balance card when there are two or more points', async () => {
    const { rerender } = await renderPage(<WalletHomePage {...props({ headlineSeries: [1, 2, 1.5], headlineSeriesTrend: Trend.POSITIVE })} />);

    expect(screen.getByLabelText('Portfolio value today')).toBeTruthy();

    await rerender(wrapPage(<WalletHomePage {...props({ headlineSeries: [1] })} />));
    expect(screen.queryByLabelText('Portfolio value today')).toBeNull();
  });

  it('shows setup cards and Explore tokens instead of the tabs for a first wallet', async () => {
    const onBackUpPhrase = jest.fn();
    const onOpenExploreToken = jest.fn();
    const onGetStarted = jest.fn();
    const exploreTokens = [{ key: 'gns', name: 'Gnoswap', symbol: 'GNS', imageUrl: 'https://resource.test/gns.png', price: '$0.3851', change: '▼ 5.21%', trend: Trend.NEGATIVE }];
    const page = props({ firstWallet: true, onBackUpPhrase, onGetStarted, exploreTokens, onOpenExploreToken, headline: '$0.00', headlineCaption: '0.00%', headlineSeries: [1, 2] });
    const { rerender } = await renderPage(<WalletHomePage {...page} />);

    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('1,234.5 GNOT')).toBeNull();
    expect(screen.queryByLabelText('Portfolio value today')).toBeNull();
    expect(screen.getByText('Welcome to ADENA')).toBeTruthy();
    expect(screen.getByText('Finish setting up your wallet to begin swapping in seconds.')).toBeTruthy();
    // The first card hints at the swipe; the backup card keeps its status.
    expect(screen.getByText('Swipe')).toBeTruthy();
    expect(screen.getByText('Required')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('home-backup-reminder'));
    await fireEvent.press(screen.getByTestId('home-guide-receive'));
    await fireEvent.press(screen.getByTestId('home-guide-get-started'));
    expect(onBackUpPhrase).toHaveBeenCalledTimes(1);
    expect(page.onReceive).toHaveBeenCalledTimes(1);
    expect(onGetStarted).toHaveBeenCalledTimes(1);

    expect(screen.getByText('Explore tokens')).toBeTruthy();
    expect(screen.root!.queryAll(node => node.type === 'Image' && (node.props.source as { uri?: string })?.uri === 'https://resource.test/gns.png')).toHaveLength(1);
    expect(screen.getByText('▼ 5.21%')).toBeTruthy();
    await fireEvent.press(screen.getByText('Gnoswap'));
    expect(onOpenExploreToken).toHaveBeenCalledWith('gns');
    expect(screen.getByTestId('home-send')).toBeTruthy();

    // Without data the Explore section is left out; a view-only wallet never gets the first-wallet layout.
    await rerender(wrapPage(<WalletHomePage {...page} exploreTokens={[]} />));
    expect(screen.queryByText('Explore tokens')).toBeNull();
    await rerender(wrapPage(<WalletHomePage {...page} viewOnly />));
    expect(screen.queryByTestId('home-setup-cards')).toBeNull();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('shows a neutral skeleton without tabs, cards or a filled card while the layout is pending', async () => {
    const { rerender } = await renderPage(<WalletHomePage {...props({ layoutPending: true, firstWallet: true, onBackUpPhrase: jest.fn(), headlineLoading: true, headline: undefined })} />);

    expect(screen.getByLabelText('Loading tokens')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByText('Welcome to ADENA')).toBeNull();
    expect(screen.queryByTestId('home-backup-reminder')).toBeNull();
    expect(screen.getByTestId('balance-card')).not.toHaveStyle({ backgroundColor: darkColors.action.primary });

    // View-only wallets never get the first-wallet layout, so they keep the regular loading state.
    await rerender(wrapPage(<WalletHomePage {...props({ layoutPending: true, viewOnly: true })} />));
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('keeps only Send and Receive in the action grid, with Scan in the header', async () => {
    await renderPage(<WalletHomePage {...props()} />);

    for (const name of ['Buy', 'Swap']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }

    expect(screen.getByTestId('home-scan')).toBeTruthy();
    expect(screen.getByTestId('home-send')).toBeTruthy();
    expect(screen.getByTestId('home-receive')).toBeTruthy();
  });

  it('tints the balance change caption', async () => {
    await renderPage(<WalletHomePage {...props()} />);

    expect(screen.getByTestId('balance-card-caption')).toHaveTextContent('▲ $12.00 (0.98%)');
    expect(screen.getByTestId('balance-card-caption')).toHaveStyle({ color: darkColors.status.success });
  });

  it('toggles the hidden tokens section and opens a hidden token', async () => {
    const onToggleHidden = jest.fn();
    const onOpenToken = jest.fn();
    const hiddenAssets = [{ key: 'bar', symbol: 'BAR', name: 'Bar Token', quantity: '2.5 BAR', value: '$9.00', trend: Trend.NEUTRAL, loading: false }];
    const { rerender } = await renderPage(<WalletHomePage {...props({ hiddenCount: 1, hiddenAssets, onToggleHidden, onOpenToken })} />);

    expect(screen.queryByText('Bar Token')).toBeNull();
    await fireEvent.press(screen.getByText('Hidden tokens (1)'));
    expect(onToggleHidden).toHaveBeenCalledTimes(1);

    await rerender(wrapPage(<WalletHomePage {...props({ hiddenCount: 1, hiddenAssets, hiddenExpanded: true, onToggleHidden, onOpenToken })} />));
    expect(screen.getByTestId('home-hidden-tokens').props.accessibilityState).toEqual({ expanded: true });
    expect(screen.getByText('2.5 BAR')).toBeTruthy();
    expect(screen.queryByText('$9.00')).toBeNull();
    await fireEvent.press(screen.getByText('Bar Token'));
    expect(onOpenToken).toHaveBeenCalledWith('bar');
    await fireEvent.press(screen.getByTestId('home-hidden-tokens-help'));
    expect(screen.getByText(/tokens you hid from Manage tokens/)).toBeTruthy();

    await rerender(wrapPage(<WalletHomePage {...props({ hiddenCount: 0, hiddenAssets: [], onToggleHidden })} />));
    expect(screen.queryByText(/Hidden tokens \(/)).toBeNull();
  });

  it('shows the backup reminder until the view-only variant hides it with the actions', async () => {
    const onBackUpPhrase = jest.fn();
    const { rerender } = await renderPage(<WalletHomePage {...props({ onBackUpPhrase })} />);

    expect(screen.getByText('Back up your wallet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('home-backup-reminder'));
    expect(onBackUpPhrase).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('This is a view-only wallet')).toBeNull();

    await rerender(wrapPage(<WalletHomePage {...props({ onBackUpPhrase, viewOnly: true, hiddenCount: 2, onToggleHidden: jest.fn() })} />));
    expect(screen.getByText('This is a view-only wallet')).toBeTruthy();
    expect(screen.queryByTestId('home-backup-reminder')).toBeNull();

    for (const name of ['Send', 'Receive', 'Manage tokens']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }

    // The header Scan stays; the hidden tokens line drops its chevron.
    expect(screen.getByTestId('home-scan')).toBeTruthy();
    expect(screen.getByText('Hidden tokens (2)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Switch account' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy address' })).toBeTruthy();
  });

  it('shows the balance error, testnet badge and loading skeletons', async () => {
    await renderPage(
      <WalletHomePage {...props({
        isTestnet: true,
        networkName: 'Testnet 13',
        headline: undefined,
        headlineCaption: undefined,
        headlineLoading: true,
        error: 'Network unreachable',
        assets: [{ key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', trend: Trend.NEUTRAL, loading: true }],
      })}
      />,
    );

    expect(screen.getByText('Testnet 13')).toBeTruthy();
    expect(screen.getByText('Unable to load balances')).toBeTruthy();
    expect(screen.getByText('Network unreachable')).toBeTruthy();
  });

  it('shows a busy skeleton list instead of rows while assets load', async () => {
    const { rerender } = await renderPage(<WalletHomePage {...props({ assetsLoading: true, assetPlaceholderCount: 2 })} />);

    expect(screen.getByLabelText('Loading tokens').props.accessibilityState).toEqual({ busy: true });
    expect(screen.queryByText('Gno.land')).toBeNull();
    expect(screen.getByRole('button', { name: 'Manage tokens' })).toBeTruthy();

    await rerender(wrapPage(<WalletHomePage {...props()} />));
    expect(screen.queryByLabelText('Loading tokens')).toBeNull();
    expect(screen.getByText('1,234.5 GNOT')).toBeTruthy();
    expect(screen.getByText('0 GNS')).toBeTruthy();
  });

  it('replaces the token list with the getting-started guide for an empty wallet', async () => {
    const onReceive = jest.fn();
    const onGetStarted = jest.fn();
    const { rerender } = await renderPage(<WalletHomePage {...props({ emptyGuide: true, onReceive, onGetStarted })} />);

    expect(screen.queryByText('1,234.5 GNOT')).toBeNull();
    await fireEvent.press(screen.getByTestId('home-guide-receive'));
    expect(onReceive).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Explore and learn the essentials of your new wallet.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Get started with ADENA' }));
    expect(onGetStarted).toHaveBeenCalledTimes(1);

    await rerender(wrapPage(<WalletHomePage {...props({ emptyGuide: true, viewOnly: true })} />));
    expect(screen.queryByTestId('home-empty-guide')).toBeNull();
    expect(screen.getByText('1,234.5 GNOT')).toBeTruthy();
  });

  it('renders an empty token list with only the manage action', async () => {
    await renderPage(<WalletHomePage {...props({ assets: [], accountName: 'A very long account name that should be truncated on screen' })} />);

    expect(screen.getByText('A very long account name that should be truncated on screen')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Manage tokens' })).toBeTruthy();
  });

  it('lists image-only collection cards on the NFTs tab and opens them', async () => {
    const page = props({ tab: 'nfts' });

    await renderPage(<WalletHomePage {...page} />);

    expect(screen.queryByRole('button', { name: 'Manage tokens' })).toBeNull();
    expect(screen.queryByText('Gnopher')).toBeNull();
    expect(screen.queryByText('3 items')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Gnopher' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Untitled' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Manage NFTs' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'Tokens' }));

    expect(page.onOpenCollection).toHaveBeenNthCalledWith(1, 'col-1');
    expect(page.onOpenCollection).toHaveBeenNthCalledWith(2, 'col-2');
    expect(page.onManageNfts).toHaveBeenCalledTimes(1);
    expect(page.onTabChange).toHaveBeenCalledWith('tokens');
  });

  it('offers Share and Hide collection on a long-pressed card', async () => {
    const onShareCollection = jest.fn();
    const onHideCollection = jest.fn();

    await renderPage(<WalletHomePage {...props({ tab: 'nfts', onShareCollection, onHideCollection })} />);
    anchorPopovers();
    await fireEvent(screen.getByRole('button', { name: 'Gnopher' }), 'longPress');
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Share' }));
    expect(onShareCollection).toHaveBeenCalledWith('col-1');

    await fireEvent(screen.getByRole('button', { name: 'Untitled' }), 'longPress');
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Hide collection' }));
    expect(onHideCollection).toHaveBeenCalledWith('col-2');
  });

  it('shows loading and empty collectible states', async () => {
    const { rerender } = await renderPage(<WalletHomePage {...props({ tab: 'nfts', nftLoading: true })} />);

    expect(screen.getByText('Loading collectibles…')).toBeTruthy();

    await rerender(<WalletHomePage {...props({ tab: 'nfts', collections: [] })} />);
    expect(screen.getByText('No collectibles yet')).toBeTruthy();
    expect(screen.queryByText(/collectibles ·/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Manage NFTs' })).toBeTruthy();

    await rerender(<WalletHomePage {...props({ tab: 'nfts', collections: [], onManageNfts: undefined })} />);
    expect(screen.queryByRole('button', { name: 'Manage NFTs' })).toBeNull();
  });

  it('shows a retryable error instead of the empty state when collectibles fail to load', async () => {
    const onRetryNfts = jest.fn();

    await renderPage(<WalletHomePage {...props({ tab: 'nfts', collections: [], nftError: 'Indexer down', onRetryNfts })} />);

    expect(screen.getByText('Couldn’t load collectibles')).toBeTruthy();
    expect(screen.getByText('Indexer down')).toBeTruthy();
    expect(screen.queryByText('No collectibles yet')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryNfts).toHaveBeenCalledTimes(1);
  });

  it('explains unsupported NFTs and hides the manage action', async () => {
    await renderPage(<WalletHomePage {...props({ tab: 'nfts', nftSupported: false })} />);

    expect(screen.getByText('NFTs are not available')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage NFTs' })).toBeNull();
  });
});
