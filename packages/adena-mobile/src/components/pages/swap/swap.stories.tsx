import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import { fn } from 'storybook/test';

import { SwapAction } from '../../../presenters/swap.presenter';
import { SwapPage, SwapPageProps } from './swap';
import { SwapTokenView } from './swap-token-sheet';

const GNOT: SwapTokenView = { id: 'ugnot', symbol: 'GNOT', name: 'Gno.land', localIcon: 'gnot', balanceLabel: '11,301.850689', fiatLabel: '≈ $4,746.78', verified: true };
const GNS: SwapTokenView = { id: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', name: 'Gnoswap', pathLabel: 'gno.land/r/gnoswap/gns', balanceLabel: '49,985.05', fiatLabel: '≈ $2,099.37', verified: true };
const BUBBLE: SwapTokenView = { id: 'gno.land/r/demo/bubble.BUBBLE', symbol: 'BUBBLE', name: 'Bubble', pathLabel: 'gno.land/r/demo/bubble', verified: false };

const feeOptions = [
  { tier: 'SLOW' as const, label: 'Slow', feeLabel: '0.009595 GNOT' },
  { tier: 'AVERAGE' as const, label: 'Average', feeLabel: '0.010554 GNOT' },
  { tier: 'FAST' as const, label: 'Fast', feeLabel: '0.011514 GNOT' },
];

const settingsSheet: SwapPageProps['settingsSheet'] = {
  visible: false,
  autoSlippage: true,
  autoSlippageLabel: '0.5%',
  slippageValueLabel: '0.50%',
  deadlineValueLabel: '10 minutes',
  slippageText: '',
  deadlineText: '10',
  slippageValid: true,
  deadlineValid: true,
  canSave: false,
  onSelectAuto: fn(),
  onSelectCustom: fn(),
  onChangeSlippage: fn(),
  onChangeDeadline: fn(),
  onSave: fn(),
  onClose: fn(),
};

const tokenSheet: SwapPageProps['tokenSheet'] = {
  visible: false,
  title: 'Select token',
  query: '',
  onChangeQuery: fn(),
  quickTokens: [],
  tokens: [GNOT, GNS, BUBBLE],
  loading: false,
  onSelect: fn(),
  onClose: fn(),
};

const meta = {
  title: 'Pages/Swap',
  component: SwapPage,
  parameters: { layout: 'fullscreen' },
  args: {
    onClose: fn(),
    onOpenSettings: fn(),
    sell: { token: GNOT, amount: '', fiatLabel: '$0', balanceLabel: '11,301.850689', focused: true },
    buy: { amount: '' },
    onSelectSellToken: fn(),
    onSelectBuyToken: fn(),
    onFocusSell: fn(),
    onFocusBuy: fn(),
    onFlip: fn(),
    onMax: fn(),
    onKeyPress: fn(),
    action: { label: 'Select a token', action: SwapAction.NONE, disabled: true, loading: false },
    onAction: fn(),
    tokenSheet,
    settingsSheet,
    confirming: false,
    onConfirm: fn(),
    onCloseReview: fn(),
  },
} satisfies Meta<typeof SwapPage>;

export default meta;

type Story = StoryObj<typeof meta>;

const quoted = {
  providerLabel: 'GnoSwap',
  sell: { token: GNOT, amount: '50', fiatLabel: '≈ $21.00', balanceLabel: '11,301.850689', focused: true },
  buy: { token: GNS, amount: '207.568', fiatLabel: '≈ $20.98', balanceLabel: '49,985.05' },
  networkFeeLabel: '< $0.01',
  action: { label: 'Review', action: SwapAction.REVIEW, disabled: false, loading: false },
} satisfies Partial<SwapPageProps>;

// 10-04: GNOT to sell, no token to buy yet.
export const SelectToken: Story = {};

// 10-05
export const TokenSheet: Story = { args: { tokenSheet: { ...tokenSheet, visible: true } } };

// 10-06
export const Quote: Story = { args: quoted };

// Without a GNOT price the fee shows in GNOT.
export const QuoteFeeInGnot: Story = { args: { ...quoted, networkFeeLabel: '0.010554 GNOT' } };

export const MaxLoading: Story = { args: { maxLoading: true } };

export const Insufficient: Story = {
  args: {
    ...quoted,
    sell: { ...quoted.sell, amount: '20000', insufficient: true },
    action: { label: 'Not enough GNOT', action: SwapAction.NONE, disabled: true, loading: false },
  },
};

// 10-07
export const Review: Story = {
  args: {
    ...quoted,
    review: {
      pay: { caption: 'You pay', token: GNOT, amountLabel: '50 GNOT', fiatLabel: '≈ $21.00' },
      receive: { caption: 'You receive (estimated)', token: GNS, amountLabel: '207.568 GNS', fiatLabel: '≈ $20.98' },
      networkFeeLabel: '< $0.01',
      rows: [
        { label: 'Min. received', value: '206.53016 GNS', emphasis: true },
        { label: 'Rate', value: '1 GNOT = 4.15136 GNS (≈$0.42)' },
        { label: 'Price impact', value: '0.02%' },
        { label: 'Max. slippage', value: '0.5%' },
        { label: 'Deadline', value: '10 min' },
        { label: 'Network', value: 'Gno.land' },
      ],
      fee: { options: feeOptions, selected: 'AVERAGE', onSelect: fn(), customAdjustment: '', onChangeCustomAdjustment: fn(), tooLow: false },
    },
  },
};

// 10-09
export const SlippageSettings: Story = {
  args: {
    ...quoted,
    settingsSheet: { ...settingsSheet, visible: true, initialView: 'slippage', receiveAtLeastLabel: 'Receive at least 206.53016 GNS' },
  },
};

// 10-11
export const Pending: Story = {
  args: { pending: { title: 'Swap pending', description: 'We’ll notify you when your swap is complete.' }, onClosePending: fn() },
};

export const Unavailable: Story = {
  args: { unavailable: { title: 'Swap isn’t available here', description: 'GnoSwap isn’t available on Test12. Switch to a Gno.land network with GnoSwap to swap tokens.' } },
};
