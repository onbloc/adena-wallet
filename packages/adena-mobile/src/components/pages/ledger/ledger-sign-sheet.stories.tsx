import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { sheetDecorator } from '../../../stories/sheet-decorator';
import { LedgerSignSheet } from './ledger-sign-sheet';

const meta = {
  title: 'Pages/Ledger/LedgerSignSheet',
  component: LedgerSignSheet,
  parameters: { layout: 'fullscreen' },
  decorators: [sheetDecorator],
  args: { stage: 'confirm', accountName: 'Ledger 1', onCancel: fn() },
} satisfies Meta<typeof LedgerSignSheet>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Confirm: Story = {};

export const Connecting: Story = { args: { stage: 'connecting' } };

export const OpenApp: Story = { args: { stage: 'openApp' } };

export const Locked: Story = { args: { stage: 'openApp', locked: true } };
