import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { NftCardView } from '../../view-models';
import { ChatNftGrid } from './chat-nft-grid';

const card = (id: string): NftCardView => ({ key: `m:${id}`, title: `#${id}`, subtitle: 'Gnoswap NFT', imageUri: null, imageLoading: false });

const meta = {
  title: 'Molecules/ChatNftGrid',
  component: ChatNftGrid,
  args: { items: [card('4'), card('7'), card('12'), card('15')], onOpen: fn() },
} satisfies Meta<typeof ChatNftGrid>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Loading: Story = { args: { items: [{ ...card('4'), imageLoading: true }, { ...card('7'), imageLoading: true }] } };

export const WithMore: Story = { args: { more: 8 } };
