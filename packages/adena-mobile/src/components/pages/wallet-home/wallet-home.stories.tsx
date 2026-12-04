import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_ASSETS, SAMPLE_AVATAR_PHOTO, SAMPLE_COLLECTIONS, SAMPLE_HIDDEN_ASSETS } from '../../../stories/fixtures';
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
    headlineCaption: '+$41.20 (2.04%) today',
    headlineCaptionColor: 'success',
    headlineLoading: false,
    assets: SAMPLE_ASSETS,
    hiddenCount: SAMPLE_HIDDEN_ASSETS.length,
    hiddenAssets: SAMPLE_HIDDEN_ASSETS,
    hiddenExpanded: false,
    onToggleHidden: fn(),
    collections: SAMPLE_COLLECTIONS,
    nftSummary: '4 collectibles · 2 collections',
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
    onHideCollection: fn(),
  },
} satisfies Meta<typeof WalletHomePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Tokens: Story = {};

export const Nfts: Story = { args: { tab: 'nfts' } };

export const Testnet: Story = { args: { networkName: 'Onyx Testnet', isTestnet: true, headline: '11,301.850689 GNOT', headlineCaption: undefined } };

export const Loading: Story = { args: { headlineLoading: true, assetsLoading: true, assetPlaceholderCount: SAMPLE_ASSETS.length } };

export const PricesLoading: Story = { args: { headlineLoading: true, assets: SAMPLE_ASSETS.map(asset => ({ ...asset, valueLoading: true })) } };

export const Empty: Story = { args: { headline: '$0.00', headlineCaption: '0.00%', assets: [], hiddenCount: 0, emptyGuide: true, collections: [] } };

export const Error: Story = { args: { error: 'Network request failed' } };

// Buy stays disabled until an on-ramp provider is available.
export const BuyEnabled: Story = { args: { onBuy: fn() } };

export const BackupReminder: Story = { args: { onBackUpPhrase: fn(), headline: '$0.00', headlineCaption: undefined } };

export const HiddenTokensExpanded: Story = { args: { hiddenExpanded: true } };

export const ViewOnly: Story = { args: { viewOnly: true, accountName: 'Watch 1', onBackUpPhrase: fn() } };

export const ProfilePhoto: Story = { args: { accountAvatarPhoto: SAMPLE_AVATAR_PHOTO } };
