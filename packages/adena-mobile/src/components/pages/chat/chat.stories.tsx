import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { fn } from 'storybook/test';

import { CHAT_APPROVAL_REVIEW, CHAT_MESSAGES, CHAT_REALM_REVIEW, CHAT_REVIEW } from '../../../stories/fixtures';
import { PHONE_FRAME } from '../../../stories/story-frame';
import { Chat } from './chat';

const meta = {
  title: 'Pages/Chat',
  component: Chat,
  parameters: { layout: 'fullscreen' },
  args: {
    messages: CHAT_MESSAGES,
    input: '',
    onChangeInput: fn(),
    sending: false,
    onSend: fn(),
    onStop: fn(),
    onNewChat: fn(),
    onBack: fn(),
    onReviewDraft: fn(),
    onDismissDraft: fn(),
    onOpenActivity: fn(),
    onOpenNft: fn(),
    onOpenTransaction: fn(),
    onOpenAsset: fn(),
    onOpenSwap: fn(),
    onOpenHistory: fn(),
    onCopyValue: fn(),
    onOpenExplorer: fn(),
    onSelectSuggestion: fn(),
  },
} satisfies Meta<typeof Chat>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Conversation: Story = {};

export const AssistantSettings: Story = {
  args: {
    usage: { state: 'limited', used: 12, limit: 30, remaining: 18, resetsAt: Date.UTC(2026, 11, 16) },
    sessions: {
      entries: new Map(),
      allowSession: true,
      mode: 'session',
      session: {
        address: 'g1nf5f04rk9t56pzdwve6rhe5gvneq6gvk2vc2pz',
        state: 'active',
        expiresAt: Date.UTC(2026, 11, 15, 12, 30),
        spendLimit: '100000ugnot',
      },
      now: Date.UTC(2026, 11, 15, 12),
      busy: false,
      onSelectMode: fn(),
      onRevoke: fn(),
      onRefresh: fn(),
      onReview: fn(),
      onReject: fn(),
      onCheckResult: fn(),
    },
  },
  render: function Settings({ sessions, ...args }) {
    const [mode, setMode] = useState(sessions?.mode);
    const { height, width } = useWindowDimensions();

    return (
      <View style={{ height: Math.min(height, PHONE_FRAME.height), width: Math.min(width, PHONE_FRAME.width) }}>
        <Chat
          {...args}
          sessions={sessions && {
            ...sessions,
            mode,
            onSelectMode: (nextMode): void => {
              setMode(nextMode);
              sessions.onSelectMode(nextMode);
            },
          }}
        />
      </View>
    );
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole('button', { name: 'Assistant settings' }));
  },
};

export const Empty: Story = { args: { messages: [], suggestions: ['What can you do?', 'What is my GNOT balance?'] } };

export const Streaming: Story = {
  args: {
    sending: true,
    input: '',
    messages: [CHAT_MESSAGES[0], { id: 's', role: 'assistant', text: 'Looking that up', streaming: true, tools: [{ id: 't', label: 'Get balance', status: 'running' }] }],
  },
};

export const TransactionDetail: Story = {
  args: {
    messages: [
      { id: 'u', role: 'user', text: '0xac55…e64a 트랜잭션 정보 알려줘' },
      {
        id: 'a',
        role: 'assistant',
        text: 'The transaction sent 15 GNOT.',
        transaction: {
          title: 'Sent',
          amountLabel: '15 GNOT',
          status: 'Confirmed',
          icon: 'send',
          dateLabel: 'November 26, 2026 3:27 PM',
          rows: [
            { label: 'To', value: 'g1nf5f...vc2pz', copy: { value: 'g1nf5f04rk9t56pzdwve6rhe5gvneq6gvk2vc2pz', label: 'Copy to address' } },
            { label: 'Network cost', value: '0.00103 GNOT' },
            { label: 'Transaction', value: 'ac550a...98e64a', open: { url: 'https://gnoscan.io/transactions/details', label: 'View on Gnoscan' } },
          ],
          moreRows: [
            { label: 'Type', value: 'Send' },
            { label: 'From', value: 'g16tfj...3h893q', copy: { value: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q', label: 'Copy from address' } },
            { label: 'Network', value: 'Gno.land Mainnet' },
            { label: 'Block', value: '1840188' },
            { label: 'Submitted on', value: 'November 26, 2026 3:27 PM' },
          ],
          hash: 'ac550af5dc49fab2fd27fe457b9ac7e4559a8bb0b6527b77645780101498e64a',
          explorerUrl: 'https://gnoscan.io/transactions/details',
          explorerName: 'Gnoscan',
        },
      },
    ],
  },
};

export const Reviewing: Story = { args: { review: { ...CHAT_REVIEW, onConfirm: fn(), onClose: fn() } } };

export const ReviewingApproval: Story = { args: { review: { ...CHAT_APPROVAL_REVIEW, onConfirm: fn(), onClose: fn() } } };

export const ReviewingRealmCall: Story = { args: { review: { ...CHAT_REALM_REVIEW, onConfirm: fn(), onClose: fn() } } };
