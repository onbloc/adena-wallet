import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { RecoveryPhrasePage } from './recovery-phrase';

const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');

const meta = {
  title: 'Pages/Settings/RecoveryPhrase',
  component: RecoveryPhrasePage,
  parameters: { layout: 'fullscreen' },
  args: {
    onOpenPasswordSheet: fn(),
    passwordSheet: { visible: false, password: '', onChangePassword: fn(), submitting: false, onConfirm: fn(), onClose: fn() },
    onCopy: fn(),
    onBack: fn(),
  },
} satisfies Meta<typeof RecoveryPhrasePage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Hidden: Story = {};

export const Revealed: Story = { args: { words: WORDS } };

export const PrivacyNotice: Story = { args: { privacySheet: { visible: true, onClose: fn(), onView: fn() } } };

export const BackupFlow: Story = { args: { words: WORDS, onContinue: fn() } };
