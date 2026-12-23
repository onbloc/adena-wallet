import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { AmountTone } from '../../view-models';
import { ActivityPage } from './activity';

const meta = {
  title: 'Pages/Activity',
  component: ActivityPage,
  parameters: { layout: 'fullscreen' },
  args: {
    sections: [
      {
        title: 'Today',
        items: [
          { key: 'tx-1', title: 'Sent', summary: '5 GNOT to g1jg8m...fvsqf5', amountLabel: '-5 GNOT', timeLabel: '1m', tone: AmountTone.DEFAULT, failed: false, icon: 'send' },
        ],
      },
      {
        title: 'July',
        items: [
          { key: 'tx-2', title: 'Received', summary: '23.54 GNS from g17290...fzat7d', amountLabel: '+23.54 GNS', timeLabel: 'Jul 16', tone: AmountTone.POSITIVE, failed: false, icon: 'receive' },
          { key: 'tx-3', title: 'Swap', description: 'ExactInSwapRoute', amountLabel: '1 GNOT', timeLabel: 'Jul 16', tone: AmountTone.DEFAULT, failed: false, icon: 'link' },
          { key: 'tx-4', title: 'Sent', summary: '0.01 GNOT to g1us84...5anjlj', amountLabel: '-0.01 GNOT', timeLabel: 'Jul 14', tone: AmountTone.MUTED, failed: true, icon: 'send' },
          { key: 'tx-5', title: 'Add package', description: 'AddPackage', timeLabel: 'Jul 2', tone: AmountTone.DEFAULT, failed: false, icon: 'plus' },
        ],
      },
    ],
    loading: false,
    loaded: true,
    loadMoreFailed: false,
    retrying: false,
    onRetry: fn(),
    supported: true,
    hasMore: false,
    loadingMore: false,
    onLoadMore: fn(),
    onOpen: fn(),
    refreshing: false,
    onRefresh: fn(),
  },
} satisfies Meta<typeof ActivityPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = { args: { sections: [] } };
