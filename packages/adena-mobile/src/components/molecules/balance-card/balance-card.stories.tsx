import type { Meta, StoryObj } from '@storybook/react-native-web-vite';

import { BalanceCard } from './balance-card';

const meta = {
  title: 'Molecules/BalanceCard',
  component: BalanceCard,
  args: { value: '$2,065.97', caption: '$52.27 (2.6%)' },
} satisfies Meta<typeof BalanceCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = { args: { loading: true } };
