import type { Meta, StoryObj } from '@storybook/react-native-web-vite';

import { Trend } from '../../../utils/price';
import { ChatRankingList } from './chat-ranking-list';

const meta = {
  title: 'Molecules/ChatRankingList',
  component: ChatRankingList,
  args: {
    ranking: {
      title: 'Most active NFT collections',
      truncated: false,
      rows: [
        { key: '1', rank: 1, name: 'GNOSWAP NFT', caption: 'GNFT · 27 holders', value: '49 events', detail: '12 mints · 37 transfers', trend: Trend.NEUTRAL },
        { key: '2', rank: 2, name: 'Coblyn Alpha Pioneer', caption: 'PIONEER · 7 holders', value: '14 events', detail: '7 mints · 7 transfers', trend: Trend.NEUTRAL },
        { key: '3', rank: 3, name: 'Wanderhat Gnomes', caption: 'GNOME · 2 holders', value: '2 events', detail: '2 mints', trend: Trend.NEUTRAL },
      ],
    },
  },
} satisfies Meta<typeof ChatRankingList>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Collections: Story = {};

export const Tokens: Story = {
  args: {
    ranking: {
      title: 'Most active tokens',
      truncated: true,
      rows: [
        { key: '1', rank: 1, name: 'Gnoswap', caption: 'GNS · 75 txs (24h)', value: '$0.01027', detail: '-3.33%', trend: Trend.NEGATIVE, token: { symbol: 'GNS' } },
        { key: '2', rank: 2, name: 'Gno.land', caption: 'GNOT · 41 txs (24h)', value: '$0.18', detail: '+2.41%', trend: Trend.POSITIVE, token: { symbol: 'GNOT', localIcon: 'gnot' } },
        { key: '3', rank: 3, name: 'FlowUSD', caption: 'FUSD · 3 txs (24h)', trend: Trend.NEUTRAL, token: { symbol: 'FUSD' }, valueLoading: true },
      ],
    },
  },
};

export const Mints: Story = {
  args: {
    ranking: {
      title: 'Latest NFT mints',
      truncated: false,
      rows: [{ key: '1', rank: 1, name: 'GNOSWAP NFT #51', caption: 'GNFT · to g1y3uy...m2v7ye', value: 'Dec 16, 2026 2:11 AM', trend: Trend.NEUTRAL }],
    },
  },
};
