import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { Trend } from '../../../utils/price';
import { ChatAssetList } from './chat-asset-list';

const meta = {
  title: 'Molecules/ChatAssetList',
  component: ChatAssetList,
  args: {
    items: [
      { key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', localIcon: 'gnot', quantity: '11.301851 GNOT', value: '$1,243.20', change: '+2.41%', trend: Trend.POSITIVE, loading: false },
      { key: 'gno.land/r/gnoswap/gns', symbol: 'GNS', name: 'GNS', quantity: '2.5 GNS', trend: Trend.NEUTRAL, loading: false },
    ],
    onOpen: fn(),
  },
} satisfies Meta<typeof ChatAssetList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Plain: Story = { args: { onOpen: undefined } };

export const OwnWallet: Story = { args: { owner: { name: 'Account 1', address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' } } };

export const OtherAddress: Story = { args: { onOpen: undefined, owner: { address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' } } };
