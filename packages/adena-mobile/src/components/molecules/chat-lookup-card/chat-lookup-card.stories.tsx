import type { Meta, StoryObj } from '@storybook/react-native-web-vite';

import { ChatLookupCard } from './chat-lookup-card';

const meta = {
  title: 'Molecules/ChatLookupCard',
  component: ChatLookupCard,
} satisfies Meta<typeof ChatLookupCard>;

export default meta;

type Story = StoryObj<typeof meta>;

const GNOT = { key: 'ugnot', symbol: 'GNOT' };
const GNS = { key: 'gno.land/r/gnoswap/gns', symbol: 'GNS' };

export const LimitOrders: Story = {
  args: {
    lookup: {
      title: 'Active limit orders',
      owner: { address: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', name: 'Account 1' },
      more: 3,
      items: [{
        key: 'limit:12',
        tokens: [GNOT, GNS],
        title: 'GNOT → GNS',
        subtitle: 'Limit order #12',
        badge: { label: 'Partially filled', tone: 'info' },
        progress: 0.2,
        rows: [
          { label: 'Sell', value: '10 GNOT' },
          { label: 'Receive at least', value: '20 GNS' },
          { label: 'Limit price', value: '1 GNOT = 2 GNS' },
          { label: 'Filled', value: '20% (2 GNOT)' },
          { label: 'Expires', value: 'Feb 21, 2026 6:00 PM' },
        ],
      }],
    },
  },
};

export const DcaOrder: Story = {
  args: {
    lookup: {
      title: 'DCA order #11',
      more: 0,
      items: [{
        key: 'dca:11',
        tokens: [GNOT, GNS],
        title: 'GNOT → GNS',
        subtitle: 'DCA order #11',
        badge: { label: 'Active', tone: 'success' },
        progress: 0.2,
        rows: [
          { label: 'Each run', value: '1 GNOT' },
          { label: 'Schedule', value: 'Every hour' },
          { label: 'Runs', value: '2 of 10' },
          { label: 'Claimable', value: '2 GNS' },
        ],
      }],
    },
  },
};

export const Rewards: Story = {
  args: {
    lookup: {
      title: 'Liquidity rewards',
      more: 0,
      notice: 'USD values are estimates. Claimable rewards may be incomplete.',
      items: [
        { key: 'claimable', tokens: [], title: 'Claimable', rows: [{ label: 'Total', value: '$12.40' }, { label: 'Swap fees', value: '$3.10' }] },
        { key: 'claimed', tokens: [], title: 'Claimed', rows: [{ label: 'Total', value: '$40.00' }] },
      ],
    },
  },
};
