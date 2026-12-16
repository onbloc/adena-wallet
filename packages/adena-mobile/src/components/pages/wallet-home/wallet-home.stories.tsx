import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_ASSETS, SAMPLE_AVATAR_PHOTO, SAMPLE_COLLECTIONS, SAMPLE_HIDDEN_ASSETS } from '../../../stories/fixtures';
import { AmountTone, Trend } from '../../view-models';
import { WalletHomePage } from './wallet-home';

const meta = {
  title: 'Pages/WalletHome',
  component: WalletHomePage,
  parameters: { layout: 'fullscreen' },
  args: {
    accountName: 'Account 1',
    address: SAMPLE_ADDRESS,
    networkName: 'Gno.land Mainnet',
    isTestnet: false,
    headline: '$2,055.24',
    headlineCaption: '▲ $41.20 (2.04%)',
    headlineCaptionColor: 'success',
    headlineLoading: false,
    assets: SAMPLE_ASSETS,
    hiddenCount: SAMPLE_HIDDEN_ASSETS.length,
    hiddenAssets: SAMPLE_HIDDEN_ASSETS,
    hiddenExpanded: false,
    onToggleHidden: fn(),
    collections: SAMPLE_COLLECTIONS,
    nftSupported: true,
    nftLoading: false,
    tab: 'tokens',
    refreshing: false,
    onRefresh: fn(),
    onTabChange: fn(),
    onCopyAddress: fn(),
    onOpenAccounts: fn(),
    onOpenSettings: fn(),
    onScan: fn(),
    onOpenToken: fn(),
    onOpenCollection: fn(),
    onManageTokens: fn(),
    onSend: fn(),
    onReceive: fn(),
    onManageNfts: fn(),
    onShareCollection: fn(),
    onHideCollection: fn(),
    activity: {
      sections: [
        {
          title: 'Today',
          items: [
            { key: 'tx-1', title: 'Sent', summary: '5 GNOT to g1jg8m...fvsqf5', amountLabel: '-5 GNOT', timeLabel: '1m', tone: AmountTone.DEFAULT, failed: false, icon: 'send' },
            { key: 'tx-2', title: 'Received', summary: '23.54 GNS from g17290...fzat7d', amountLabel: '+23.54 GNS', timeLabel: '2h', tone: AmountTone.POSITIVE, failed: false, icon: 'receive' },
          ],
        },
      ],
      loading: false,
      supported: true,
      hasMore: true,
      loadingMore: false,
      onLoadMore: fn(),
      onOpen: fn(),
    },
  },
} satisfies Meta<typeof WalletHomePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Tokens: Story = {};

export const WithSparkline: Story = { args: { headlineSeries: [2010, 2004, 2021, 2018, 2035, 2042, 2038, 2056, 2055.24], headlineSeriesTrend: Trend.POSITIVE } };

export const Activity: Story = { args: { tab: 'activity' } };

export const FirstWallet: Story = {
  args: {
    accountName: 'Wallet 1',
    headline: '$0.00',
    headlineCaption: '0.00%',
    headlineCaptionColor: undefined,
    assets: [],
    hiddenCount: 0,
    firstWallet: true,
    onBackUpPhrase: fn(),
    onGetStarted: fn(),
    onOpenExploreToken: fn(),
    exploreTokens: [
      { key: 'ugnot', name: 'Gno.land', symbol: 'GNOT', price: '$1.24', change: '▲ 0.48%', trend: Trend.POSITIVE },
      { key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', price: '$0.3851', change: '▼ 5.21%', trend: Trend.NEGATIVE },
    ],
  },
};

export const FirstWalletLoadingTokens: Story = { args: { ...FirstWallet.args, exploreTokens: [], exploreTokensLoading: true } };

export const Nfts: Story = { args: { tab: 'nfts' } };

export const Testnet: Story = { args: { networkName: 'Onyx Testnet', isTestnet: true, headline: '11,301.850689 GNOT', headlineCaption: undefined } };

export const Loading: Story = { args: { headlineLoading: true, assetsLoading: true, assetPlaceholderCount: SAMPLE_ASSETS.length } };

export const PricesLoading: Story = { args: { headlineLoading: true, assets: SAMPLE_ASSETS.map(asset => ({ ...asset, valueLoading: true })) } };

export const Empty: Story = { args: { headline: '$0.00', headlineCaption: '0.00%', headlineCaptionColor: undefined, assets: [], hiddenCount: 0, emptyGuide: true, onGetStarted: fn(), collections: [] } };

export const NegativeChange: Story = { args: { headlineCaption: '▼ $9.55 (2.42%)', headlineCaptionColor: 'error' } };

export const Error: Story = { args: { error: 'Network request failed' } };

export const BackupReminder: Story = { args: { onBackUpPhrase: fn(), headline: '$0.00', headlineCaption: undefined } };

export const HiddenTokensExpanded: Story = { args: { hiddenExpanded: true } };

export const ViewOnly: Story = { args: { viewOnly: true, accountName: 'Watch 1', onBackUpPhrase: fn() } };

export const ProfilePhoto: Story = { args: { accountAvatarPhoto: SAMPLE_AVATAR_PHOTO } };
