import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { NftCollectionPage } from './nft-collection';

const meta = {
  title: 'Pages/NftCollection',
  component: NftCollectionPage,
  parameters: { layout: 'fullscreen' },
  args: {
    name: 'Gnome Punks',
    subtitle: 'gno.land/r/demo/nft',
    stats: [{ label: 'Owned', value: '6' }, { label: 'Symbol', value: 'GNP' }, { label: 'Network', value: 'Mainnet' }],
    items: Array.from({ length: 6 }, (_, index) => ({ key: `gnp-${index + 1}`, title: `#${index + 1}`, subtitle: 'Gnome Punks', imageUri: null, imageLoading: false })),
    loading: false,
    hasMore: false,
    loadingMore: false,
    onLoadMore: fn(),
    onOpen: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof NftCollectionPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
