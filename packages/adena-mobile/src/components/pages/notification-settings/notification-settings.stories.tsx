import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { NotificationSettingsPage, NotificationTopicView } from './notification-settings';

const TOPICS: NotificationTopicView[] = [
  { topic: 'received', title: 'Received', description: 'When tokens arrive in one of your accounts.', icon: 'receive', value: true },
  { topic: 'sent', title: 'Sent', description: 'When a transfer you sent is confirmed on-chain.', icon: 'send', value: true },
  { topic: 'swap', title: 'Swaps', description: 'When a swap you made is confirmed on-chain.', icon: 'swap', value: false },
];

const meta = {
  title: 'Pages/Settings/NotificationSettings',
  component: NotificationSettingsPage,
  parameters: { layout: 'fullscreen' },
  args: { enabled: true, topics: TOPICS, onToggleEnabled: fn(), onToggleTopic: fn(), onBack: fn() },
} satisfies Meta<typeof NotificationSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Enabled: Story = {};

export const Disabled: Story = { args: { enabled: false } };

export const PermissionDenied: Story = {
  args: {
    alert: { title: 'Notifications are turned off for Adena', description: 'Allow them in your device settings to get alerts.' },
    onOpenSystemSettings: fn(),
  },
};
