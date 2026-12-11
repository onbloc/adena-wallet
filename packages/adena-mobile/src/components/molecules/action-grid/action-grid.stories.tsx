import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ActionGrid } from './action-grid';

const meta = {
  title: 'Molecules/ActionGrid',
  component: ActionGrid,
  args: {
    items: [
      { key: 'send', label: 'Send', icon: 'send', onPress: fn() },
      { key: 'receive', label: 'Receive', icon: 'receive', onPress: fn() },
    ],
  },
} satisfies Meta<typeof ActionGrid>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
