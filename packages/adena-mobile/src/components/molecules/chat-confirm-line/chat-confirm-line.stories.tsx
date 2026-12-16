import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { ChatConfirmLine } from './chat-confirm-line';

const meta = {
  title: 'Molecules/ChatConfirmLine',
  component: ChatConfirmLine,
  args: { line: '10 GNOT -> gno.land/r/gnoswap/gns.GNS', onPress: fn() },
} satisfies Meta<typeof ChatConfirmLine>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Disabled: Story = { args: { disabled: true } };
