import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { BuyCryptoPage } from './buy-crypto';

const gnot = { key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', localIcon: 'gnot' as const, quantity: '11,301.850689', valueLabel: '$4,746.78' };

const meta = {
  title: 'Pages/BuyCrypto',
  component: BuyCryptoPage,
  parameters: { layout: 'fullscreen' },
  args: {
    amountLabel: '100',
    currency: 'USD',
    estimateLabel: '~238.095 GNOT',
    token: gnot,
    tokenOptions: [gnot, { key: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', name: 'Gnoswap', quantity: '49,985', valueLabel: '$2,049.39' }],
    tokenPickerVisible: false,
    onOpenTokenPicker: fn(),
    onCloseTokenPicker: fn(),
    onSelectToken: fn(),
    presets: ['100', '300', '1000'],
    onPreset: fn(),
    canContinue: true,
    onKeyPress: fn(),
    onContinue: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof BuyCryptoPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Entry: Story = {};

export const Empty: Story = { args: { amountLabel: '', estimateLabel: '0 GNOT', canContinue: false } };

export const Unavailable: Story = {
  args: {
    tokenOptions: [],
    estimateLabel: undefined,
    canContinue: false,
    unavailable: { title: 'Buying GNOT isn\'t available yet', description: 'No payment provider supports this token yet. Check back later.' },
  },
};

export const TokenPicker: Story = { args: { tokenPickerVisible: true } };
