import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { AddWatchAccountPage } from './add-watch-account';

const meta = {
  title: 'Pages/AddWatchAccount',
  component: AddWatchAccountPage,
  parameters: { layout: 'fullscreen' },
  args: { value: '', onChangeValue: fn(), onPaste: fn(), onSubmit: fn(), onBack: fn() },
} satisfies Meta<typeof AddWatchAccountPage>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Empty: Story = {};

export const Username: Story = { args: { value: 'moul' } };

export const Address: Story = { args: { value: 'g1manfred47kzduec920z88wfr64ylksmdcedlf5', valid: true } };

export const Checking: Story = { args: { value: 'moul', submitting: true } };

export const InvalidAddress: Story = { args: { value: 'g1manfred47kzduec920z88wfr64ylksmdcedlf6', error: 'Enter a valid address' } };

export const NotFound: Story = { args: { value: 'nobody', error: 'No user named nobody on Mainnet' } };

export const AlreadyAdded: Story = { args: { value: 'g1manfred47kzduec920z88wfr64ylksmdcedlf5', error: 'This wallet is already added' } };
