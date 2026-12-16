import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ConnectLedgerPage } from './connect-ledger';

const meta = {
  title: 'Pages/Ledger/ConnectLedger',
  component: ConnectLedgerPage,
  parameters: { layout: 'fullscreen' },
  args: {
    step: { kind: 'scanning', devices: [{ id: 'a', name: 'Nano X 1A2B' }], searching: true },
    onSelectDevice: fn(),
    onSearchAgain: fn(),
    onCancel: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof ConnectLedgerPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Scanning: Story = {};

export const NothingFound: Story = { args: { step: { kind: 'scanning', devices: [], searching: false } } };

export const Checking: Story = { args: { step: { kind: 'checking' } } };

export const BluetoothOff: Story = {
  args: { step: { kind: 'problem', problem: { title: 'Turn on Bluetooth', description: 'Turn on Bluetooth to connect your Ledger.', actionLabel: 'Try again', onAction: fn() } } },
};

export const Connecting: Story = { args: { step: { kind: 'connecting', deviceName: 'Nano X 1A2B' } } };

export const OpenApp: Story = { args: { step: { kind: 'openApp', deviceName: 'Nano X 1A2B', locked: false } } };

export const Locked: Story = { args: { step: { kind: 'openApp', deviceName: 'Nano X 1A2B', locked: true } } };
