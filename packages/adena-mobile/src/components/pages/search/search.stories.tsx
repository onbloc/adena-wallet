import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_RECIPIENT } from '../../../stories/fixtures';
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
      { key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', caption: 'GNS' },
    ],
    wallets: [
      { key: 'account:1', address: SAMPLE_ADDRESS, caption: 'Your account · Gnome Wallet' },
      { key: 'account:2', address: SAMPLE_RECIPIENT, caption: 'Account' },
    ],
    collections: [{ key: 'gno.land/r/demo/nft', name: 'Gnome Punks', caption: 'Gno.land Mainnet · NFT collection', imageUri: null, imageLoading: false }],
    explore: {
      supported: true,
      tab: 'tokens',
      newlyAdded: { items: [{ key: 'gno.land/r/demo/foo.FOO', name: 'Foo', symbol: 'FOO', caption: 'FOO · Not added', value: '3d ago' }], loading: false },
      mostActive: { items: [{ key: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', caption: 'GNS · +15.5%', value: '119 transfers' }], loading: false },
      justMinted: { items: [], loading: true },
      rising: { items: [{ key: 'gnft', name: 'GNOSWAP NFT', caption: '+1 mint · 2 transfers', imageLoading: false }], loading: false },
    },
    onExploreTabChange: fn(),
    onOpenExploreToken: fn(),
    onOpenExploreCollection: fn(),
    onOpenToken: fn(),
    onOpenWallet: fn(),
    onOpenCollection: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof SearchPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Results: Story = {};

export const Explore: Story = { args: { query: '', searching: false, tokens: [], wallets: [], collections: [] } };

export const NoResults: Story = { args: { query: 'zzz', tokens: [], wallets: [], collections: [] } };
