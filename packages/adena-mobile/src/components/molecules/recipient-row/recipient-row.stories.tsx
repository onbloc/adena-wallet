import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { RecipientRow } from './recipient-row';

const meta = {
  title: 'Molecules/RecipientRow',
  component: RecipientRow,
  args: { label: 'Account 2', description: 'g1jg8m...fvsqf5', onPress: fn() },
} satisfies Meta<typeof RecipientRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Wallet: Story = {};

export const Contact: Story = { args: { label: 'Alice', icon: 'user' } };

export const AddressOnly: Story = { args: { label: 'g1jg8m...fvsqf5', description: undefined } };
