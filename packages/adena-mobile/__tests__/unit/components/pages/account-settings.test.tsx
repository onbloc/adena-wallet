import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { AccountSettingsPage, AccountSettingsPageProps, RemoveWalletSheetsProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const address = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const removal = (overrides: Partial<RemoveWalletSheetsProps> = {}): RemoveWalletSheetsProps => ({
  wallet: { name: 'Account 1', balance: '1.5 GNOT', secret: 'phrase', cloudProviderName: 'iCloud' },
  step: null,
  removing: false,
  onContinue: jest.fn(),
  onRemove: jest.fn(),
  onCancel: jest.fn(),
  ...overrides,
});

const props = (overrides: Partial<AccountSettingsPageProps> = {}): AccountSettingsPageProps => ({
  name: 'Account 1',
  address,
  onEditProfile: jest.fn(),
  connectedAppCount: 2,
  canRemove: true,
  onOpenConnectedApps: jest.fn(),
  onRequestRemove: jest.fn(),
  removal: removal(),
  onBack: jest.fn(),
  ...overrides,
});

describe('AccountSettingsPage', () => {
  it('renders the account and reports every action', async () => {
    const page = props();

    await renderPage(<AccountSettingsPage {...page} />);

    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
    expect(screen.getAllByText('Account 1')).toHaveLength(2);
    expect(screen.queryByText('Recovery phrase')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy address' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Edit profile' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Connections, 2' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));

    expect(page.onBack).toHaveBeenCalledTimes(1);
    expect(page.onEditProfile).toHaveBeenCalledTimes(1);
    expect(page.onOpenConnectedApps).toHaveBeenCalledTimes(1);
    expect(page.onRequestRemove).toHaveBeenCalledTimes(1);
  });

  it('hides removal for the last signing account', async () => {
    await renderPage(<AccountSettingsPage {...props({ canRemove: false })} />);

    expect(screen.queryByRole('button', { name: 'Remove wallet' })).toBeNull();
  });

  it('asks what is removed first', async () => {
    const page = props({ removal: removal({ step: 'confirm' }) });

    await renderPage(<AccountSettingsPage {...page} />);

    expect(screen.getByText('You’re removing Account 1')).toBeTruthy();
    expect(screen.getByText('This will remove your wallet from this device along with your recovery phrase.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('remove-wallet-cancel'));
    await fireEvent.press(screen.getByTestId('remove-wallet-continue'));
    expect(page.removal?.onCancel).toHaveBeenCalledTimes(1);
    expect(page.removal?.onContinue).toHaveBeenCalledTimes(1);
  });

  it('says the phrase stays when other wallets share it', async () => {
    await renderPage(<AccountSettingsPage {...props({ removal: removal({ step: 'confirm', wallet: { name: 'Account 2', secret: 'none' } }) })} />);

    expect(screen.getByText('This will remove your wallet from this device. Your recovery phrase stays for the other wallets made from it.')).toBeTruthy();
  });

  it('enables removal only once the backup is acknowledged', async () => {
    const page = props({ removal: removal({ step: 'acknowledge' }) });

    await renderPage(<AccountSettingsPage {...page} />);

    expect(screen.getByText('You’re removing your recovery phrase')).toBeTruthy();
    expect(screen.getByText('Make sure you’ve written down your recovery phrase or backed it up on iCloud. You will not be able to access your funds otherwise.')).toBeTruthy();
    expect(screen.getByText('1.5 GNOT')).toBeTruthy();
    expect(screen.getByText('I understand that ADENA can’t help me recover my wallets if I failed to do so.')).toBeTruthy();
    expect(screen.getByTestId('remove-wallet-confirm')).toBeDisabled();

    await fireEvent.press(screen.getByRole('checkbox', { name: 'I backed up my recovery phrase' }));
    expect(screen.getByTestId('remove-wallet-confirm')).toBeEnabled();
    await fireEvent.press(screen.getByTestId('remove-wallet-confirm'));
    expect(page.removal?.onRemove).toHaveBeenCalledTimes(1);
  });

  it('names the private key of an imported wallet', async () => {
    await renderPage(<AccountSettingsPage {...props({ removal: removal({ step: 'acknowledge', wallet: { name: 'Imported', secret: 'key', cloudProviderName: 'iCloud' } }) })} />);

    expect(screen.getByText('You’re removing your private key')).toBeTruthy();
    expect(screen.getByText('Make sure you’ve written down your private key. You will not be able to access your funds otherwise.')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'I backed up my private key' })).toBeTruthy();
  });
});
