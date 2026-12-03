import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ChatSwapCard } from './chat-swap-card';

const meta = {
  title: 'Molecules/ChatSwapCard',
  component: ChatSwapCard,
  args: { swap: { title: 'Swap 1 GNOT → GNS', amount: '1' }, onOpen: fn() },
} satisfies Meta<typeof ChatSwapCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithoutAmount: Story = { args: { swap: { title: 'Swap GNOT → GNS' } } };
