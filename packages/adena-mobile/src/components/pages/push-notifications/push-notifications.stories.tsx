import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { PushNotificationsPage } from './push-notifications';

const meta = {
  title: 'Pages/Onboarding/PushNotifications',
  component: PushNotificationsPage,
  parameters: { layout: 'fullscreen' },
  args: { onEnable: fn(), onSkip: fn(), onBack: fn() },
} satisfies Meta<typeof PushNotificationsPage>;

export default meta;

export const Default: StoryObj<typeof meta> = {};
