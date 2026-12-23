import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { NftDetailPage } from './nft-detail';

const meta = {
  title: 'Pages/NftDetail',
  component: NftDetailPage,
  parameters: { layout: 'fullscreen' },
  args: {
    name: 'Gnome Punk #7',
    collectionName: 'Gnome Punks',
    collectionDescription: 'gno.land/r/demo/nft',
    imageUri: null,
    imageLoading: false,
    description: '4444 of the friendliest gnomes on Gno.land.',
    rows: [{ label: 'Token ID', value: '7' }, { label: 'Network', value: 'Mainnet' }, { label: 'Owned by', value: 'Account 1' }],
    traits: [{ label: 'Hat', value: 'Alien Antenna' }, { label: 'Body', value: 'Gnome Green' }],
    onOpenCollection: fn(),
    onSend: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof NftDetailPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const ViewOnly: Story = { args: { onSend: undefined, traits: [], description: undefined } };
