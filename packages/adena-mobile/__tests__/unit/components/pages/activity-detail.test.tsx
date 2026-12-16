import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { ActivityDetailPage, ActivityDetailPageProps } from '../../../../src/components/pages';
import { lightColors } from '../../../../src/theme/colors';
import { anchorPopovers } from '../../../helpers/popover';
import { renderPage } from './render-page';

const hash = 'A1B2C3D4E5F60718293A4B5C6D7E8F9011223344556677889900AABBCCDDEEFF';

const onCopyAddress = jest.fn();
const onOpenHash = jest.fn();

const props = (overrides: Partial<ActivityDetailPageProps> = {}): ActivityDetailPageProps => ({
  title: 'Sent',
  amountLabel: '1,000,000,000.123456 GNOT',
  amountColor: 'primary',
  status: 'Confirmed',
  icon: 'send',
  dateLabel: 'November 8, 2024 1:42 PM',
  rows: [
    { label: 'To', value: 'g1jg8m...fvsqf5', onCopy: onCopyAddress, copyLabel: 'Copy to address' },
    { label: 'Network fee', value: '0.0001 GNOT' },
    { label: 'Transaction', value: 'A1B2C3...DDEEFF', onOpen: onOpenHash, openLabel: 'View on Gnoscan' },
  ],
  moreRows: [{ label: 'Block', value: '42' }],
  onCopyHash: jest.fn(),
  onOpenExplorer: jest.fn(),
  explorerName: 'Gnoscan',
  onBack: jest.fn(),
  ...overrides,
});

describe('ActivityDetailPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    anchorPopovers();
  });

  it('renders a sent transfer and reports every action', async () => {
    const page = props();

    await renderPage(<ActivityDetailPage {...page} />);

    expect(screen.getByRole('header', { name: '1,000,000,000.123456 GNOT' })).toBeTruthy();
    expect(screen.getByText('Sent')).toBeTruthy();
    expect(screen.getByText('November 8, 2024 1:42 PM')).toBeTruthy();
    expect(screen.getByText('A1B2C3...DDEEFF')).toBeTruthy();
    expect(screen.queryByText(hash)).toBeNull();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.getByText('0.0001 GNOT')).toBeTruthy();
    expect(screen.queryByText('Confirmed')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await fireEvent.press(screen.getByRole('button', { name: 'View on Gnoscan' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Copy to address' }));

    expect(page.onBack).toHaveBeenCalledTimes(1);
    expect(onOpenHash).toHaveBeenCalledTimes(1);
    expect(onCopyAddress).toHaveBeenCalledTimes(1);
  });

  it('copies the transaction ID and opens the explorer from the menu', async () => {
    const page = props();

    await renderPage(<ActivityDetailPage {...page} />);

    await fireEvent.press(screen.getByTestId('activity-menu'));
    await fireEvent.press(screen.getByText('Copy transaction ID'));
    await fireEvent.press(screen.getByTestId('activity-menu'));
    await fireEvent.press(screen.getByText('View on Gnoscan'));

    expect(page.onCopyHash).toHaveBeenCalledTimes(1);
    expect(page.onOpenExplorer).toHaveBeenCalledTimes(1);
  });

  it('reveals the secondary rows with Show more', async () => {
    await renderPage(<ActivityDetailPage {...props()} />);

    expect(screen.queryByText('42')).toBeNull();
    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('42')).toBeTruthy();
    await fireEvent.press(screen.getByText('Show less'));
    expect(screen.queryByText('42')).toBeNull();
  });

  it('titles a failed call without amount, menu or rows', async () => {
    await renderPage(<ActivityDetailPage {...props({ status: 'Failed', amountLabel: undefined, amountColor: 'disabled', onCopyHash: undefined, onOpenExplorer: undefined, rows: [], moreRows: [] })} />);

    expect(screen.getByRole('header', { name: 'Transaction details' })).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.queryByTestId('activity-menu')).toBeNull();
    expect(screen.queryByText('Show more')).toBeNull();
  });

  it('names the explorer of the network in the menu', async () => {
    await renderPage(<ActivityDetailPage {...props({ explorerName: 'Mintscan' })} />);

    await fireEvent.press(screen.getByTestId('activity-menu'));
    expect(screen.getByText('View on Mintscan')).toBeTruthy();
  });

  it('shows the USD value and the token image of a transfer and offers help', async () => {
    const page = props({ amountFiatLabel: '$5.00', token: { symbol: 'GNOT' }, onGetHelp: jest.fn() });

    await renderPage(<ActivityDetailPage {...page} />);

    expect(screen.getByText('$5.00')).toBeTruthy();
    expect(screen.getByText('G')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('activity-menu'));
    await fireEvent.press(screen.getByTestId('activity-get-help'));
    expect(page.onGetHelp).toHaveBeenCalledTimes(1);
  });

  it('renders a swap with both sides and keeps the rows below Show more', async () => {
    const swap = { sent: { label: 'Gno.land', amountLabel: '1 GNOT', fiatLabel: '$2.00' }, received: { label: 'Gnoswap', amountLabel: '4.55 GNS' } };

    await renderPage(<ActivityDetailPage {...props({ title: 'Swapped', icon: 'tokenSwap', swap, amountFiatLabel: '$9.99' })} />);

    expect(screen.getByRole('header', { name: 'Transaction details' })).toBeTruthy();
    expect(screen.getByText('1 GNOT')).toBeTruthy();
    expect(screen.getByText('$2.00')).toBeTruthy();
    expect(screen.getByText('4.55 GNS')).toBeTruthy();
    expect(screen.queryByText('$9.99')).toBeNull();
    expect(screen.getByText('A1B2C3...DDEEFF')).toBeTruthy();
  });

  it('separates bold-label rows with dividers and shows a provider caption', async () => {
    await renderPage(<ActivityDetailPage {...props({ labelEmphasis: true, caption: 'GnoSwap' })} />);

    expect(screen.getByText('GnoSwap')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    // One divider between each of the three rows.
    expect(screen.root!.queryAll(node => node.type === 'View' && node.props.style?.height === StyleSheet.hairlineWidth)).toHaveLength(2);
    // The label takes the row style and the value the muted one.
    expect(screen.getByText('To')).toHaveStyle({ color: lightColors.text.primary });
    expect(screen.getByText('0.0001 GNOT')).toHaveStyle({ color: lightColors.text.secondary });
  });
});
