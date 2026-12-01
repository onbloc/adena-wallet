import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ActivityDetailPage } from './activity-detail';

const meta = {
  title: 'Pages/ActivityDetail',
  component: ActivityDetailPage,
  parameters: { layout: 'fullscreen' },
  args: {
    title: 'Sent',
    amountLabel: '5 GNOT',
    amountColor: 'primary',
    status: 'Confirmed',
    icon: 'send',
    dateLabel: 'November 8, 2024 1:42 PM',
    rows: [
      { label: 'To', value: 'g1jg8m...fvsqf5', onCopy: fn(), copyLabel: 'Copy to address' },
      { label: 'Network cost', value: '0.0001 GNOT' },
      { label: 'Transaction', value: 'A1B2C3...DDEEFF', onOpen: fn(), openLabel: 'View on Gnoscan' },
    ],
    moreRows: [
      { label: 'Type', value: 'Transfer' },
      { label: 'From', value: 'g1semy...fvakl4', onCopy: fn(), copyLabel: 'Copy from address' },
      { label: 'Network', value: 'Mainnet' },
      { label: 'Block', value: '1234567' },
      { label: 'Submitted on', value: '2024-11-08 13:42' },
    ],
    onCopyHash: fn(),
    onOpenExplorer: fn(),
    explorerName: 'Gnoscan',
    onBack: fn(),
  },
} satisfies Meta<typeof ActivityDetailPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Sent: Story = {};

export const ContractCall: Story = {
  args: {
    title: 'ExactInSwapRoute',
    amountLabel: undefined,
    icon: 'link',
    rows: [
      { label: 'Network cost', value: '0.03 GNOT' },
      { label: 'Transaction', value: 'C157AB...8689AF', onOpen: fn(), openLabel: 'View on Gnoscan' },
    ],
  },
};

export const Failed: Story = { args: { status: 'Failed', amountColor: 'disabled' } };
