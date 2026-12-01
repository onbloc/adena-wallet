import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ASSETS } from '../../../stories/fixtures';
import { TokenDetailsPage } from './token-details';

const CHART = [1.02, 1.04, 1.01, 1.06, 1.05, 1.09, 1.08, 1.12, 1.1, 1.15, 1.14, 1.18, 1.16, 1.2, 1.22, 1.21, 1.25];

const meta = {
  title: 'Pages/TokenDetails',
  component: TokenDetailsPage<string>,
  parameters: { layout: 'fullscreen' },
  args: {
    asset: SAMPLE_ASSETS[1],
    about: 'Gnoswap is the first concentrated liquidity AMM on Gno.land, built for capital-efficient trading.',
    market: {
      priceLabel: '$0.0162',
      changeLabel: '+0.41% · Today',
      changeColor: 'success',
      chart: CHART,
      loading: false,
      stats: [{ label: 'Market cap', value: '$16.2M' }, { label: '24h volume', value: '$310K' }],
      links: [{ label: 'Website', url: 'https://gnoswap.io', host: 'gnoswap.io' }],
    },
    ranges: ['1H', '1D', '1W', '1M', '1Y'],
    range: '1D',
    onRangeChange: fn(),
    balanceValueLabel: '$812.04',
    activity: { sections: [], loading: false, supported: true, hasMore: false, loadingMore: false, onLoadMore: fn(), onOpen: fn() },
    refreshing: false,
    onRefresh: fn(),
    onSend: fn(),
    onReceive: fn(),
    hidden: false,
    onToggleHidden: fn(),
    onOpenLink: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof TokenDetailsPage<string>>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = { args: { market: { ...meta.args.market, loading: true } } };

export const Unlisted: Story = { args: { onSend: undefined, onReceive: undefined, onToggleHidden: undefined, onAdd: fn() } };
