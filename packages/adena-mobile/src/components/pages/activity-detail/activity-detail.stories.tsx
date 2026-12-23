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
    amountFiatLabel: '$5.00',
    status: 'Confirmed',
    icon: 'send',
    token: { symbol: 'GNOT', localIcon: 'gnot' },
    dateLabel: 'November 8, 2024 1:42 PM',
    labelEmphasis: true,
    rows: [
      { label: 'To', value: 'Alice', onCopy: fn(), copyLabel: 'Copy to address' },
      { label: 'Network fee', value: '0.0001 GNOT' },
      { label: 'Transaction', value: 'A1B2C3...DDEEFF', onOpen: fn(), openLabel: 'View on Gnoscan' },
    ],
    moreRows: [
      { label: 'Type', value: 'Transfer' },
      { label: 'From', value: 'g1semy...fvakl4', onCopy: fn(), copyLabel: 'Copy from address' },
      { label: 'Network', value: 'Mainnet' },
      { label: 'Block', value: '1234567' },
      { label: 'Submitted on', value: 'Nov 8, 2024 1:42 PM' },
    ],
    onCopyHash: fn(),
    onOpenExplorer: fn(),
    explorerName: 'Gnoscan',
    onGetHelp: fn(),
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
    token: undefined,
    icon: 'link',
    rows: [
      { label: 'Network fee', value: '0.03 GNOT' },
      { label: 'Transaction', value: 'C157AB...8689AF', onOpen: fn(), openLabel: 'View on Gnoscan' },
    ],
  },
};

export const Failed: Story = { args: { status: 'Failed', amountColor: 'disabled' } };

export const Swap: Story = {
  args: {
    title: 'Swapped',
    amountLabel: undefined,
    token: undefined,
    icon: 'tokenSwap',
    labelEmphasis: false,
    caption: 'GnoSwap',
    dateLabel: 'September 18, 2026 · 2:29 PM',
    swap: {
      sent: { label: 'Gno.land', amountLabel: '1 GNOT', fiatLabel: '$0.42' },
      received: { label: 'Gnoswap', amountLabel: '4.550753 GNS', fiatLabel: '$0.41' },
    },
    rows: [
      { label: 'Network fee', value: '<$0.01' },
      { label: 'Transaction ID', value: 'C157AB...8689AF', onOpen: fn(), openLabel: 'View on Gnoscan' },
      { label: 'Submitted on', value: 'Sep 18, 2026 2:29 PM' },
    ],
    moreRows: [
      { label: 'Type', value: 'Swap' },
      { label: 'Network', value: 'Mainnet' },
      { label: 'Block', value: '1234567' },
    ],
  },
};
