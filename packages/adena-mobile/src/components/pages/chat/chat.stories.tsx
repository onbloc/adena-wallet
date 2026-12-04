import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { CHAT_APPROVAL_REVIEW, CHAT_MESSAGES, CHAT_REALM_REVIEW, CHAT_REVIEW, CHAT_SETTINGS } from '../../../stories/fixtures';
import { AmountTone } from '../../view-models';
import { Chat } from './chat';

const meta = {
  title: 'Pages/Chat',
  component: Chat,
  parameters: { layout: 'fullscreen' },
  args: {
    messages: CHAT_MESSAGES,
    setup: { kind: 'ready' },
    onOpenSettings: fn(),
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
    settings: { ...CHAT_SETTINGS, onSave: fn(), onClose: fn() },
    onSelectSuggestion: fn(),
  },
} satisfies Meta<typeof Chat>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Conversation: Story = {};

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
        text: '',
        transaction: {
          title: 'Send',
          amountLabel: '-15 GNOT',
          tone: AmountTone.DEFAULT,
          status: 'Confirmed',
          explorerName: 'Gnoscan',
          explorerUrl: 'https://gnoscan.io/transactions/details',
          rows: [
            { label: 'Date', value: 'Nov 26, 2026, 3:27 PM' },
            { label: 'Type', value: 'Send' },
            { label: 'From', value: 'g16tfj...3h893q', copy: { value: 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q', label: 'Copy from address' } },
            { label: 'To', value: 'g1nf5f...vc2pz', copy: { value: 'g1nf5f04rk9t56pzdwve6rhe5gvneq6gvk2vc2pz', label: 'Copy to address' } },
            { label: 'Network fee', value: '0.00103 GNOT' },
            { label: 'Network', value: 'Gno.land Mainnet' },
            { label: 'Block', value: '1840188' },
          ],
        },
      },
    ],
  },
};

export const NeedsKey: Story = { args: { messages: [], setup: { kind: 'needs-key' } } };

export const LocalModelDownloading: Story = { args: { messages: [], setup: { kind: 'local-model', state: 'downloading', percentage: 42 } } };

export const Reviewing: Story = { args: { review: { ...CHAT_REVIEW, onConfirm: fn(), onClose: fn() } } };

export const ReviewingApproval: Story = { args: { review: { ...CHAT_APPROVAL_REVIEW, onConfirm: fn(), onClose: fn() } } };

export const ReviewingRealmCall: Story = { args: { review: { ...CHAT_REALM_REVIEW, onConfirm: fn(), onClose: fn() } } };

export const SettingsOpen: Story = { args: { settings: { ...CHAT_SETTINGS, visible: true, onSave: fn(), onClose: fn() } } };
