import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { BackupCompletePage } from './backup-complete';

const meta = {
  title: 'Pages/Backup/BackupComplete',
  component: BackupCompletePage,
  parameters: { layout: 'fullscreen' },
  args: { providerName: 'iCloud', onBack: fn() },
} satisfies Meta<typeof BackupCompletePage>;

export default meta;

export const Default: StoryObj<typeof meta> = {};
