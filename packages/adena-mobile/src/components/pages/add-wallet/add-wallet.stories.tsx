import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { sheetDecorator } from '../../../stories/sheet-decorator';
import { AddWalletPage } from './add-wallet';

const meta = {
  title: 'Pages/AddWallet',
  component: AddWalletPage,
  parameters: { layout: 'fullscreen' },
  decorators: [sheetDecorator],
  args: { onCreate: fn(), onAddViewOnly: fn(), onImport: fn(), onHardware: fn(), onClose: fn() },
} satisfies Meta<typeof AddWalletPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Creating: Story = { args: { creating: true } };

export const WithoutHardware: Story = { args: { onHardware: undefined } };
