import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SwapSettingsSheet } from './swap-settings-sheet';

const meta = {
  title: 'Pages/Swap/SettingsSheet',
  component: SwapSettingsSheet,
  args: {
    visible: true,
    autoSlippage: true,
    autoSlippageLabel: '0.5%',
    slippageValueLabel: 'Auto · 0.5%',
    slippageText: '',
    onSelectAuto: fn(),
    onSelectCustom: fn(),
    onChangeSlippage: fn(),
    onCommitSlippage: fn(),
    onClose: fn(),
  },
} satisfies Meta<typeof SwapSettingsSheet>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Auto: Story = {};

export const Custom: Story = { args: { autoSlippage: false, slippageText: '1', slippageValueLabel: '1%' } };

export const HighSlippage: Story = {
  args: { initialView: 'slippage', autoSlippage: false, slippageText: '10', slippageValueLabel: '10%', slippageWarning: 'High slippage: your swap may be front-run and fill at a worse price.' },
};

export const Slippage: Story = { args: { initialView: 'slippage', receiveAtLeastLabel: 'Receive at least 206.53016 GNS' } };

export const SlippageCustom: Story = { args: { initialView: 'slippage', autoSlippage: false, slippageText: '5.5', slippageValueLabel: '5.5%' } };
