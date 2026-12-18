import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_RECIPIENT } from '../../../stories/fixtures';
import { Trend } from '../../view-models';
import { SearchPage } from './search';

const meta = {
  title: 'Pages/Search',
  component: SearchPage,
  parameters: { layout: 'fullscreen' },
  args: {
    query: 'gn',
    onChangeQuery: fn(),
    searching: true,
    tokens: [
      { key: 'ugnot', name: 'Gno.land', symbol: 'GNOT', localIcon: 'gnot', caption: 'GNOT' },
      { key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', caption: 'GNS · gno.land/r/gnoswap/gns' },
    ],
    wallets: [
      { key: 'account:1', address: SAMPLE_ADDRESS, caption: 'Your account · Gnome Wallet' },
      { key: 'account:2', address: SAMPLE_RECIPIENT, caption: 'Account' },
      { key: 'user:gnome', address: SAMPLE_RECIPIENT, caption: 'Account', username: 'gnome' },
    ],
    collections: [{ key: 'gno.land/r/demo/nft', name: 'Gnome Punks', imageUri: null, imageLoading: false }],
    topTokens: {
      supported: true,
      loading: false,
      items: [
        { key: 'ugnot', name: 'Gno.land', symbol: 'GNOT', localIcon: 'gnot', caption: '$1.02M Vol', price: '$1.24', change: '▲ 0.83%', trend: Trend.POSITIVE },
        { key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', caption: '$481.68K Vol', price: '$0.3851', change: '▼ 1.93%', trend: Trend.NEGATIVE },
      ],
    },
    favoriteTokens: [
      { key: 'ugnot', symbol: 'GNOT', price: '$1.24', change: '▼ 0.10%', trend: Trend.NEGATIVE },
      { key: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', price: '$0.3851', change: '▲ 1.93%', trend: Trend.POSITIVE },
    ],
    onOpenFavoriteToken: fn(),
    onOpenTopToken: fn(),
    onOpenToken: fn(),
    onOpenWallet: fn(),
    onOpenCollection: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof SearchPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Results: Story = {};

export const TopTokens: Story = { args: { query: '', searching: false, tokens: [], wallets: [], collections: [] } };

export const NoFavorites: Story = { args: { query: '', searching: false, favoriteTokens: [] } };

export const TopTokensLoading: Story = { args: { query: '', searching: false, topTokens: { supported: true, loading: true, items: [] } } };

export const Unsupported: Story = { args: { query: '', searching: false, topTokens: { supported: false, loading: false, items: [] } } };

export const NoResults: Story = { args: { query: 'zzz', tokens: [], wallets: [], collections: [] } };
