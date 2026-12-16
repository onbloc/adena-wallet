import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { CHAT_DRAFT } from '../../../stories/fixtures';
import { ChatDraftCard } from './chat-draft-card';

const meta = {
  title: 'Molecules/ChatDraftCard',
  component: ChatDraftCard,
  args: { draft: CHAT_DRAFT, onReview: fn(), onDismiss: fn(), onViewActivity: fn() },
} satisfies Meta<typeof ChatDraftCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Pending: Story = {};

export const RealmCall: Story = {
  args: {
    draft: {
      id: 'call',
      title: 'Call Vote',
      rows: [
        { label: 'From', value: 'Account 1' },
        { label: 'Realm', value: 'gno.land/r/demo/poll', multiline: true },
        { label: 'id', value: '3', multiline: true },
        { label: 'voter', value: 'true', multiline: true },
        { label: 'Network', value: 'Gno.land Mainnet' },
      ],
      state: 'pending',
    },
  },
};

export const LimitOrder: Story = {
  args: {
    draft: {
      id: 'order',
      title: 'Create limit order',
      rows: [
        { label: 'Sell', value: '10 GNS' },
        { label: 'Buy', value: 'GNOT' },
        { label: 'Limit price', value: '0.5 GNOT per GNS' },
        { label: 'Expires', value: 'In 7 days' },
      ],
      state: 'pending',
    },
  },
};

export const Sent: Story = { args: { draft: { ...CHAT_DRAFT, state: 'sent' } } };

export const Dismissed: Story = { args: { draft: { ...CHAT_DRAFT, state: 'dismissed' } } };

export const Submitted: Story = { args: { draft: { ...CHAT_DRAFT, state: 'submitted', message: 'Submitted. Confirmation is pending.' } } };

export const Unconfirmed: Story = { args: { draft: { ...CHAT_DRAFT, state: 'unconfirmed', message: 'Outcome not confirmed. Check Activity before sending again.' } } };
