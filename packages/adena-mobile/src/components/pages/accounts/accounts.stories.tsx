import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { AvatarColor } from '../../../domain/account';
import { SAMPLE_ADDRESS, SAMPLE_RECIPIENT } from '../../../stories/fixtures';
import { sheetDecorator } from '../../../stories/sheet-decorator';
import { AccountsPage } from './accounts';

const meta = {
  title: 'Pages/Accounts',
  component: AccountsPage,
  parameters: { layout: 'fullscreen' },
  decorators: [sheetDecorator],
  args: {
    current: { id: 'a1', name: 'Account 1', address: SAMPLE_ADDRESS },
    accounts: [{ id: 'a2', name: 'Account 2', address: SAMPLE_RECIPIENT, balance: '58.82 GNOT', avatarColor: AvatarColor.BLUE }],
    onSelect: fn(),
    onAddWallet: fn(),
    onOpenWalletSettings: fn(),
  },
} satisfies Meta<typeof AccountsPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const SwitchWallet: Story = {};

export const WithViewOnly: Story = {
  args: {
    accounts: [
      { id: 'a2', name: 'Account 2', address: SAMPLE_RECIPIENT, balance: '58.82 GNOT', avatarColor: AvatarColor.BLUE },
      { id: 'w1', name: 'moul', address: 'g1manfred47kzduec920z88wfr64ylksmdcedlf5', balance: '1,204.5 GNOT', viewOnly: true },
    ],
  },
};

export const ViewOnlyCurrent: Story = {
  args: {
    current: { id: 'w1', name: 'moul', address: 'g1manfred47kzduec920z88wfr64ylksmdcedlf5', viewOnly: true },
    accounts: [{ id: 'a1', name: 'Account 1', address: SAMPLE_ADDRESS, balance: '12.5 GNOT' }],
  },
};

export const SingleWallet: Story = { args: { accounts: [] } };
