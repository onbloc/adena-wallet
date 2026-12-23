import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { AdvancedSettingsPage } from './advanced-settings';

const meta = {
  title: 'Pages/AdvancedSettings',
  component: AdvancedSettingsPage,
  parameters: { layout: 'fullscreen' },
  args: {
    networkName: 'Mainnet',
    onOpenChangePassword: fn(),
    onLock: fn(),
    onOpenNetworks: fn(),
    onOpenAddressBook: fn(),
    onOpenReset: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof AdvancedSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
