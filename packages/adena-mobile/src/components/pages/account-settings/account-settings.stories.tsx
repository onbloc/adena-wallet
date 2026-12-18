import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_AVATAR_PHOTO } from '../../../stories/fixtures';
import { AccountSettingsPage } from './account-settings';
import { RemoveWalletSheetsProps } from './remove-wallet-sheets';

const removal = (overrides: Partial<RemoveWalletSheetsProps> = {}): RemoveWalletSheetsProps => ({
  wallet: { name: 'Account 1', balance: '0 GNOT', secret: 'phrase', cloudProviderName: 'iCloud' },
  step: null,
  removing: false,
  onContinue: fn(),
  onRemove: fn(),
  onCancel: fn(),
  ...overrides,
});

const meta = {
  title: 'Pages/AccountSettings',
  component: AccountSettingsPage,
  parameters: { layout: 'fullscreen' },
  args: {
    name: 'Account 1',
    address: SAMPLE_ADDRESS,
    onEditProfile: fn(),
    connectedAppCount: 2,
    canRemove: true,
    onOpenConnectedApps: fn(),
    onRequestRemove: fn(),
    removal: removal(),
    onBack: fn(),
  },
} satisfies Meta<typeof AccountSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithPhoto: Story = { args: { avatarPhoto: SAMPLE_AVATAR_PHOTO } };

export const LastAccount: Story = { args: { canRemove: false } };

export const RemoveConfirm: Story = { args: { removal: removal({ step: 'confirm' }) } };

export const RemoveAcknowledge: Story = { args: { removal: removal({ step: 'acknowledge' }) } };

export const Removing: Story = { args: { removal: removal({ step: 'acknowledge', removing: true }) } };

export const RemoveSharedPhrase: Story = { args: { removal: removal({ step: 'confirm', wallet: { name: 'Account 2', secret: 'none' } }) } };
