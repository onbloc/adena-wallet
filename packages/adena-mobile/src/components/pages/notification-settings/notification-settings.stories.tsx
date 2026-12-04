import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { allNotifications } from '../../../domain/preferences';
import { NotificationSettingsPage } from './notification-settings';

const meta = {
  title: 'Pages/Settings/NotificationSettings',
  component: NotificationSettingsPage,
  parameters: { layout: 'fullscreen' },
  args: { values: allNotifications(true), onToggle: fn(), onBack: fn() },
} satisfies Meta<typeof NotificationSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AllOn: Story = {};

export const Mixed: Story = { args: { values: { ...allNotifications(false), notifySecurityAlerts: true } } };
