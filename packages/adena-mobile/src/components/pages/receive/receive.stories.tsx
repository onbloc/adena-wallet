import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS } from '../../../stories/fixtures';
import { ReceivePage } from './receive';

const meta = {
  title: 'Pages/Receive',
  component: ReceivePage,
  parameters: { layout: 'fullscreen' },
  args: {
    view: 'options',
    accountName: 'Account 1',
    address: SAMPLE_ADDRESS,
    networkName: 'Gno.land Mainnet',
    tokenSymbol: 'GNOT',
    tokenLocalIcon: 'gnot',
    onCopy: fn(),
    onShowQr: fn(),
    onClose: fn(),
    onOpenNetworks: fn(),
    onScan: fn(),
  },
} satisfies Meta<typeof ReceivePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Qr: Story = { args: { view: 'qr' } };

export const QrWithoutActions: Story = { args: { view: 'qr', onOpenNetworks: undefined, onScan: undefined } };
