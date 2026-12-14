import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { ReceivePage, ReceivePageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const props = (overrides: Partial<ReceivePageProps> = {}): ReceivePageProps => ({
  view: 'options',
  accountName: 'Account 1',
  address,
  networkName: 'Gno.land',
  onCopy: jest.fn(),
  onShowQr: jest.fn(),
  onClose: jest.fn(),
  ...overrides,
});

describe('ReceivePage', () => {
  it('shows the account with Copy address and Show QR, and no close button', async () => {
    const page = props();

    await renderPage(<ReceivePage {...page} />);

    expect(screen.getByText('Receive crypto')).toBeTruthy();
    expect(screen.getByText('Fund your wallet by transferring crypto from another wallet or account.')).toBeTruthy();
    expect(screen.getByText('Account 1')).toBeTruthy();
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.queryByText('Scan a QR code')).toBeNull();
    expect(screen.queryByText('From an account')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Show QR' }));

    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(page.onCopy).toHaveBeenCalledTimes(1);
    expect(page.onShowQr).toHaveBeenCalledTimes(1);
  });

  it('shows the QR view with the network warning, networks and the scanner', async () => {
    const page = props({ view: 'qr', onOpenNetworks: jest.fn(), onScan: jest.fn() });

    await renderPage(<ReceivePage {...page} />);

    expect(screen.getByText('Receive')).toBeTruthy();
    expect(screen.getByText('Only send Gno.land assets to this address.')).toBeTruthy();
    expect(screen.getByLabelText(`QR code of ${address}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy address' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Gno.land' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a QR code' }));

    expect(page.onOpenNetworks).toHaveBeenCalledTimes(1);
    expect(page.onScan).toHaveBeenCalledTimes(1);
  });

  it('renders long names and testnet labels', async () => {
    const accountName = 'An extremely long account name used for layout testing purposes';

    await renderPage(<ReceivePage {...props({ accountName })} />);
    expect(screen.getByText(accountName)).toBeTruthy();

    await renderPage(<ReceivePage {...props({ view: 'qr', networkName: 'Testnet 13' })} />);
    expect(screen.getByText('Testnet 13')).toBeTruthy();
    expect(screen.getByText('Only send Testnet 13 assets to this address.')).toBeTruthy();
  });
});
