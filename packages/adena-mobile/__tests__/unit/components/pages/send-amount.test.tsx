import { fireEvent, screen, within } from '@testing-library/react-native';
import React from 'react';

import { SendAmountPage, SendAmountPageProps, TransferReview } from '../../../../src/components/pages';
import { FeeTier } from '../../../../src/domain/fee';
import { renderPage } from './render-page';

const recipient = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const review = (overrides: Partial<TransferReview> = {}): TransferReview => ({
  amountLabel: '12.5 GNOT',
  networkLabel: 'Gno.land Mainnet',
  recipientAddress: recipient,
  feeLabel: '0.0001 GNOT',
  fee: {
    options: [
      { tier: FeeTier.SLOW, label: 'Slow', feeLabel: '0.00005 GNOT' },
      { tier: FeeTier.AVERAGE, label: 'Average', feeLabel: '0.0001 GNOT' },
    ],
    selected: FeeTier.AVERAGE,
    onSelect: jest.fn(),
    customAdjustment: '',
    onChangeCustomAdjustment: jest.fn(),
    tooLow: false,
  },
  ...overrides,
});

const props = (overrides: Partial<SendAmountPageProps> = {}): SendAmountPageProps => ({
  amount: '12.5',
  symbol: 'GNOT',
  available: '1,000',
  recipientAddress: recipient,
  recipientLabel: 'Alice',
  canReview: true,
  preparing: false,
  onKeyPress: jest.fn(),
  onMax: jest.fn(),
  onReview: jest.fn(),
  onBack: jest.fn(),
  confirming: false,
  onConfirm: jest.fn(),
  onCloseReview: jest.fn(),
  memo: '',
  onChangeMemo: jest.fn(),
  memoSheetVisible: false,
  onOpenMemo: jest.fn(),
  onCloseMemo: jest.fn(),
  tokenOptions: [
    { key: 'ugnot', symbol: 'GNOT', name: 'Gno.land', balanceLabel: '1,000 GNOT' },
    { key: 'gns', symbol: 'GNS', name: 'Gnoswap' },
  ],
  tokenPickerVisible: false,
  onOpenTokenPicker: jest.fn(),
  onCloseTokenPicker: jest.fn(),
  onSelectToken: jest.fn(),
  ...overrides,
});

describe('SendAmountPage', () => {
  it('renders the amount form and reports keypad, max, memo, picker, review and back', async () => {
    const page = props();

    await renderPage(<SendAmountPage {...page} />);

    expect(screen.getByText('12.5')).toBeTruthy();
    expect(screen.getByText('1,000 GNOT')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Memo, Optional' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('keyboardkey', { name: '7' }));
    await fireEvent.press(screen.getByRole('keyboardkey', { name: 'Decimal point' }));
    await fireEvent.press(screen.getByRole('keyboardkey', { name: 'Delete' }));
    await fireEvent.press(screen.getByText('Max'));
    await fireEvent.press(screen.getByText('GNOT'));
    await fireEvent.press(screen.getByRole('button', { name: 'Memo, Optional' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    expect(page.onKeyPress).toHaveBeenNthCalledWith(1, '7');
    expect(page.onKeyPress).toHaveBeenNthCalledWith(2, '.');
    expect(page.onKeyPress).toHaveBeenNthCalledWith(3, 'backspace');
    expect(page.onMax).toHaveBeenCalledTimes(1);
    expect(page.onOpenTokenPicker).toHaveBeenCalledTimes(1);
    expect(page.onOpenMemo).toHaveBeenCalledTimes(1);
    expect(page.onReview).toHaveBeenCalledTimes(1);
    expect(page.onBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Send 12.5 GNOT')).toBeNull();
  });

  it('shows the fiat value, fee estimate and history caption and changes the recipient from its card', async () => {
    const page = props({ fiatLabel: '$4.20', feeLabel: '<$0.01', recipientCaption: '2 previous transfers', onChangeRecipient: jest.fn() });

    await renderPage(<SendAmountPage {...page} />);

    expect(screen.getByText('$4.20')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.getByText('<$0.01')).toBeTruthy();
    expect(screen.getByText('2 previous transfers')).toBeTruthy();
    expect(screen.queryByText('g1jg8m...fvsqf5')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Select token, GNOT' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Alice, g1jg8m...fvsqf5' }));

    expect(page.onOpenTokenPicker).toHaveBeenCalledTimes(1);
    expect(page.onChangeRecipient).toHaveBeenCalledTimes(1);
  });

  it('leaves the fee line empty until an estimate is available', async () => {
    await renderPage(<SendAmountPage {...props()} />);

    expect(screen.queryByText('Network fee')).toBeNull();
    expect(screen.getByTestId('send-fee-estimate')).toBeTruthy();
  });

  it('keeps the recipient card static without a change handler', async () => {
    await renderPage(<SendAmountPage {...props()} />);

    expect(screen.queryByRole('button', { name: 'Alice, g1jg8m...fvsqf5' })).toBeNull();
    expect(screen.getByText('Alice')).toBeTruthy();
  });

  it('shows the network and the unverified token path only when one is given', async () => {
    const transfer = review({ tokenPath: 'gno.land/r/demo/usdc.USDC' });
    const { rerender } = await renderPage(<SendAmountPage {...props({ review: review() })} />);

    expect(screen.getByLabelText('Network, Gno.land Mainnet')).toBeTruthy();
    expect(screen.queryByText('Token path')).toBeNull();
    expect(screen.queryByText('Unverified')).toBeNull();

    await rerender(<SendAmountPage {...props({ review: transfer })} />);

    expect(screen.getByLabelText('Token path, gno.land/r/demo/usdc.USDC, Unverified')).toBeTruthy();
    expect(screen.getByText('gno.land/r/demo/usdc.USDC').props.numberOfLines).toBeUndefined();
    expect(screen.getByText('Unverified')).toBeTruthy();
  });

  it('reviews on a full page with the recipient name, a short address and the fee', async () => {
    const transfer = review({ recipientName: 'Alice', amountFiatLabel: '$5.00', fromName: 'Account 1' });

    await renderPage(<SendAmountPage {...props({ review: transfer })} />);

    expect(screen.getByText('Review send')).toBeTruthy();
    expect(screen.getByText('You send')).toBeTruthy();
    expect(screen.getByText('To')).toBeTruthy();
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.queryByText(recipient)).toBeNull();
    expect(screen.getByText('$5.00')).toBeTruthy();
    expect(screen.getByText('From wallet')).toBeTruthy();
    expect(screen.getByText('Account 1')).toBeTruthy();
    expect(screen.getByText('0.0001 GNOT')).toBeTruthy();
    expect(screen.queryByText('Total')).toBeNull();
    expect(screen.getByText('Gno.land Mainnet')).toBeTruthy();
    // The amount form is replaced, not covered.
    expect(screen.queryByRole('keyboardkey', { name: '1' })).toBeNull();
  });

  it('warns before confirmation only when the storage deposit could not be estimated', async () => {
    await renderPage(<SendAmountPage {...props({ review: review({ storageDepositUnknown: true }) })} />);
    expect(screen.getByText('Storage deposit not estimated')).toBeTruthy();

    await renderPage(<SendAmountPage {...props({ review: review() })} />);
    expect(screen.queryByText('Storage deposit not estimated')).toBeNull();
  });

  it('shows the short address as the recipient without a name', async () => {
    await renderPage(<SendAmountPage {...props({ review: review() })} />);

    expect(screen.getAllByText('g1jg8m...fvsqf5')).toHaveLength(1);
  });

  it('reveals the full recipient address from its card and shortens it again', async () => {
    await renderPage(<SendAmountPage {...props({ review: review({ recipientName: 'Alice' }) })} />);

    await fireEvent.press(screen.getByTestId('review-recipient'));
    expect(screen.getByText(recipient)).toBeTruthy();
    expect(screen.getByTestId('review-recipient').props.accessibilityState).toMatchObject({ expanded: true });

    await fireEvent.press(screen.getByTestId('review-recipient'));
    expect(screen.queryByText(recipient)).toBeNull();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
  });

  it('shows placeholders, the error and blocks review while unavailable', async () => {
    const page = props({ amount: '', available: undefined, canReview: false, error: 'Insufficient balance' });

    await renderPage(<SendAmountPage {...page} />);

    expect(screen.getAllByText('0')).toHaveLength(2);
    expect(screen.getByText('… GNOT')).toBeTruthy();
    expect(screen.getByText('Insufficient balance')).toBeTruthy();
    await fireEvent.press(screen.getByText('Max'));
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));

    expect(page.onMax).not.toHaveBeenCalled();
    expect(page.onReview).not.toHaveBeenCalled();
  });

  it('shows the fee estimation progress', async () => {
    const page = props({ preparing: true });

    await renderPage(<SendAmountPage {...page} />);

    expect(screen.getByText('Estimating fee…')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('send-review'));
    expect(page.onReview).not.toHaveBeenCalled();
  });

  it('reviews the memo with a static fee row and reports confirm and back', async () => {
    const transfer = review({ memo: 'Rent for November' });
    const page = props({ amount: '999999999999.123456', memo: 'Rent for November', review: transfer, reviewError: 'Out of gas' });

    await renderPage(<SendAmountPage {...page} />);

    expect(screen.getByText('Memo')).toBeTruthy();
    expect(screen.getByText('Rent for November')).toBeTruthy();
    expect(screen.getByText('Out of gas')).toBeTruthy();
    // The default tier's fee is shown; no tier sheet opens from it.
    expect(screen.getByLabelText('Network fee, 0.0001 GNOT')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Network fee, 0.0001 GNOT' })).toBeNull();
    expect(screen.queryByText('Slow')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Send 12.5 GNOT' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    expect(transfer.fee.onSelect).not.toHaveBeenCalled();
    expect(page.onConfirm).toHaveBeenCalledTimes(1);
    expect(page.onCloseReview).toHaveBeenCalledTimes(1);
  });

  it('omits the memo row when absent, flags a low fee and ignores back while confirming', async () => {
    const page = props({ review: review({ fee: { ...review().fee, tooLow: true } }), confirming: true });

    await renderPage(<SendAmountPage {...page} />);

    expect(screen.queryByText('Memo')).toBeNull();
    expect(screen.getByText('Network fee too low')).toBeTruthy();
    expect(screen.getByText('Broadcasting…')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(page.onCloseReview).not.toHaveBeenCalled();
  });

  it('edits the memo in its sheet', async () => {
    const page = props({ memoSheetVisible: true, memo: 'hi' });

    await renderPage(<SendAmountPage {...page} />);

    await fireEvent.changeText(screen.getByLabelText('Memo (optional)'), 'hello');
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await fireEvent(screen.getByLabelText('Memo (optional)'), 'accessibilityEscape');

    expect(page.onChangeMemo).toHaveBeenCalledWith('hello');
    expect(page.onCloseMemo).toHaveBeenCalledTimes(2);
  });

  it('lists tokens in the picker and reports the selection', async () => {
    const page = props({ tokenPickerVisible: true });

    await renderPage(<SendAmountPage {...page} />);

    await fireEvent.press(screen.getByText('Gno.land'));
    await fireEvent.press(screen.getByText('Gnoswap'));

    // Closes by drag or scrim only, as in the design.
    expect(within(screen.getByText('Select a token').parent!.parent!).queryByRole('button', { name: 'Close' })).toBeNull();
    expect(page.onSelectToken).toHaveBeenNthCalledWith(1, 'ugnot');
    expect(page.onSelectToken).toHaveBeenNthCalledWith(2, 'gns');
  });

  it('renders an empty token picker', async () => {
    await renderPage(<SendAmountPage {...props({ tokenPickerVisible: true, tokenOptions: [] })} />);

    expect(screen.getByText('Select a token')).toBeTruthy();
    expect(screen.queryByText('Gnoswap')).toBeNull();
  });
});
