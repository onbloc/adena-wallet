import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ConnectedAppsPage } from './connected-apps';

const meta = {
  title: 'Pages/ConnectedApps',
  component: ConnectedAppsPage,
  parameters: { layout: 'fullscreen' },
  args: {
    apps: [
      { origin: 'https://gnoswap.io', name: 'Gnoswap', detail: 'Gno.land Mainnet · Account 1' },
      { origin: 'https://gnoscan.io', name: 'Gnoscan', detail: 'Testnet · Savings' },
    ],
    onDisconnect: fn(),
    onDisconnectAll: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof ConnectedAppsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = { args: { apps: [] } };
