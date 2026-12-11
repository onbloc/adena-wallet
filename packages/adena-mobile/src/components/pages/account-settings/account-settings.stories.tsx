import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SAMPLE_ADDRESS, SAMPLE_AVATAR_PHOTO } from '../../../stories/fixtures';
import { AccountSettingsPage } from './account-settings';

const meta = {
  title: 'Pages/AccountSettings',
  component: AccountSettingsPage,
  parameters: { layout: 'fullscreen' },
  args: {
    name: 'Account 1',
    address: SAMPLE_ADDRESS,
    sourceLabel: 'Recovery phrase · #1',
    onEditProfile: fn(),
    connectedAppCount: 2,
    hasRecoveryPhrase: true,
    canRemove: true,
    onCopyAddress: fn(),
    onOpenConnectedApps: fn(),
    onOpenRecoveryPhrase: fn(),
    onRequestRemove: fn(),
    removeSheet: { visible: false, password: '', onChangePassword: fn(), submitting: false, onConfirm: fn(), onClose: fn() },
    onBack: fn(),
  },
} satisfies Meta<typeof AccountSettingsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithPhoto: Story = { args: { avatarPhoto: SAMPLE_AVATAR_PHOTO } };

export const ImportedOnlyAccount: Story = { args: { sourceLabel: 'Imported key', hasRecoveryPhrase: false, canRemove: false } };
