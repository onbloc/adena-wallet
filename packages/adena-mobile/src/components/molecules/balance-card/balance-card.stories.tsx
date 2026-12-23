import type { Meta, StoryObj } from '@storybook/react-native-web-vite';

import { BalanceCard } from './balance-card';

const meta = {
  title: 'Molecules/BalanceCard',
  component: BalanceCard,
  args: { value: '$2,065.97', caption: '▲ $52.27 (2.60%)', captionColor: 'success' },
} satisfies Meta<typeof BalanceCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Negative: Story = { args: { caption: '▼ $9.55 (2.42%)', captionColor: 'error' } };

export const Flat: Story = { args: { value: '$0.00', caption: '0.00%', captionColor: undefined } };

export const Loading: Story = { args: { loading: true } };

export const WithSparkline: Story = { args: { series: [2010, 2004, 2021, 2018, 2035, 2042, 2038, 2056, 2065.97], seriesTrend: 'positive' } };

export const Plain: Story = { args: { value: '$0.00', caption: '0.00%', captionColor: undefined, plain: true } };

export const FirstWallet: Story = { args: { value: '$0.00', caption: '$0.00%', captionColor: 'disabled' } };
