import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ChatSwapQuoteView } from '../../view-models';
import { ChatSwapCard } from './chat-swap-card';

const meta = {
  title: 'Molecules/ChatSwapCard',
  component: ChatSwapCard,
  args: { swap: { title: 'Swap 1 GNOT → GNS', amount: '1' }, onOpen: fn() },
} satisfies Meta<typeof ChatSwapCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

const QUOTE: ChatSwapQuoteView = { status: 'ready', rows: [{ label: 'You receive', value: '≈ 4.15136 GNS' }, { label: 'Rate', value: '1 GNOT = 4.15136 GNS' }, { label: 'Price impact', value: '<0.01%' }] };

export const WithQuote: Story = { args: { swap: { title: 'Swap 1 GNOT → GNS', amount: '1', quote: QUOTE } } };

export const HighPriceImpact: Story = { args: { swap: { title: 'Swap 1 GNOT → GNS', amount: '1', quote: { ...QUOTE, warning: 'High price impact. Check the quote on the swap screen.' } } } };

export const Loading: Story = { args: { swap: { title: 'Swap 1 GNOT → GNS', amount: '1', quote: { status: 'loading', rows: [] } } } };

export const Unavailable: Story = { args: { swap: { title: 'Swap 1 GNOT → GNS', amount: '1', quote: { status: 'unavailable', rows: [] } } } };

export const WithoutAmount: Story = { args: { swap: { title: 'Swap GNOT → GNS' } } };
