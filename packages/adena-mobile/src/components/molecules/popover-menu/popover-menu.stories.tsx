import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { PopoverMenu } from './popover-menu';

const meta = {
  title: 'Molecules/PopoverMenu',
  component: PopoverMenu,
  args: {
    items: [
      { key: 'send', label: 'Send', icon: 'send', onPress: fn() },
      { key: 'share', label: 'Share', icon: 'share', onPress: fn() },
      { key: 'hide', label: 'Hide token', icon: 'eyeOff', destructive: true, onPress: fn() },
    ],
  },
} satisfies Meta<typeof PopoverMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
