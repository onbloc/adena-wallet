import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_RECIPIENT } from '../../../stories/fixtures';
import { SendRecipientPage } from './send-recipient';

const meta = {
  title: 'Pages/SendRecipient',
  component: SendRecipientPage,
  parameters: { layout: 'fullscreen' },
  args: {
    query: '',
    onChangeQuery: fn(),
    onScan: fn(),
    addressBook: [{ key: 'alice', label: 'Alice', address: SAMPLE_RECIPIENT }],
    myAccounts: [
      { key: 'acc-2', label: 'Account 2', address: SAMPLE_ADDRESS },
      { key: 'acc-3', label: 'Savings', address: 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj' },
    ],
    onSelectRecipient: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof SendRecipientPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Result: Story = {
  args: { query: SAMPLE_RECIPIENT, result: { key: SAMPLE_RECIPIENT, label: 'Address', address: SAMPLE_RECIPIENT }, addressBook: [], myAccounts: [] },
};

export const InvalidAddress: Story = { args: { query: 'g1nope', error: 'Enter a valid Gno.land address.', addressBook: [], myAccounts: [] } };
