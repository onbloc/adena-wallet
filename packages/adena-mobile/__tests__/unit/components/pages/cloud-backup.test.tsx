import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { CloudBackupPage, CloudBackupPageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const sheet = () => ({
  visible: false,
  password: '',
  onChangePassword: jest.fn(),
  error: undefined,
  submitting: false,
  onConfirm: jest.fn(),
  onClose: jest.fn(),
});

const props = (overrides: Partial<CloudBackupPageProps> = {}): CloudBackupPageProps => ({
  providerName: 'iCloud',
  state: { kind: 'none' },
  onBackUp: jest.fn(),
  onRetry: jest.fn(),
  onDelete: jest.fn(),
  deleteDialogVisible: false,
  deleting: false,
  onConfirmDelete: jest.fn(),
  onCancelDelete: jest.fn(),
  walletPasswordSheet: sheet(),
  onBack: jest.fn(),
  ...overrides,
});

describe('CloudBackupPage', () => {
  it('explains the backup and starts one from the password field', async () => {
    const page = props();

    await renderPage(<CloudBackupPage {...page} />);

    expect(screen.getByText('iCloud backup')).toBeTruthy();
    expect(screen.getByText('Back up to iCloud')).toBeTruthy();
    expect(screen.getByText('Setting a password will encrypt your recovery phrase backup, adding an extra level of protection if your iCloud account is ever compromised.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(page.onBackUp).toHaveBeenCalledTimes(1);
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('asks whether to back up before the first backup', async () => {
    const startSheet = { visible: true, onCancel: jest.fn(), onContinue: jest.fn() };

    await renderPage(<CloudBackupPage {...props({ providerName: 'Google Drive', startSheet })} />);

    expect(screen.getByText('Back up recovery phrase to Google Drive?')).toBeTruthy();
    expect(screen.getByText('You haven’t backed up your recovery phrase to Google Drive yet. By doing so, you can recover your wallet just by being logged in to Google Drive on any device.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByTestId('cloud-backup-start-continue'));
    expect(startSheet.onCancel).toHaveBeenCalledTimes(1);
    expect(startSheet.onContinue).toHaveBeenCalledTimes(1);
  });

  it('shows a ready backup like the design', async () => {
    const page = props({ state: { kind: 'backedUp', outdated: false, items: ['Recovery phrase'] } });

    await renderPage(<CloudBackupPage {...page} />);

    expect(screen.getByText(/^By having your recovery phrase backed up to iCloud/)).toBeTruthy();
    expect(screen.getByLabelText('Recovery phrase, Backed up')).toBeTruthy();
    expect(screen.queryByText(/^Last backup/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back up again' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete backup' }));
    expect(page.onDelete).toHaveBeenCalledTimes(1);
  });

  it('asks to back up again when outdated', async () => {
    const page = props({ providerName: 'Google Drive', state: { kind: 'backedUp', outdated: true, items: ['Recovery phrase', 'Private key'] } });

    await renderPage(<CloudBackupPage {...page} />);

    expect(screen.getByText('Google Drive backup')).toBeTruthy();
    expect(screen.getByText('Accounts changed since your last backup')).toBeTruthy();
    expect(screen.getByLabelText('Private key, Out of date')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back up again' }));
    expect(page.onBackUp).toHaveBeenCalledTimes(1);
  });

  it('shows loading, errors and notices', async () => {
    const page = props({ state: { kind: 'error', title: 'iCloud is not available', description: 'Sign in.' }, notice: { title: 'Backup failed', description: 'Quota' } });

    await renderPage(<CloudBackupPage {...page} />);
    expect(screen.getByText('iCloud is not available')).toBeTruthy();
    expect(screen.getByText('Backup failed')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(page.onRetry).toHaveBeenCalledTimes(1);

    await renderPage(<CloudBackupPage {...props({ state: { kind: 'loading' } })} />);
    expect(screen.queryByRole('button', { name: 'Create a password' })).toBeNull();
  });

  it('confirms deletion in a dialog', async () => {
    const page = props({ state: { kind: 'backedUp', outdated: false, items: [] }, deleteDialogVisible: true });

    await renderPage(<CloudBackupPage {...page} />);
    expect(screen.getByText('Are you sure?')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(page.onConfirmDelete).toHaveBeenCalledTimes(1);
    expect(page.onCancelDelete).toHaveBeenCalledTimes(1);
  });

  it('warns about a cloud copy changed elsewhere and offers to back up again', async () => {
    const page = props({
      state: { kind: 'backedUp', outdated: false, items: [], remoteChange: { title: 'Updated on another device', description: 'Changed elsewhere.' } },
    });

    await renderPage(<CloudBackupPage {...page} />);
    expect(screen.getByText('Changed elsewhere.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back up again' }));
    expect(page.onBackUp).toHaveBeenCalledTimes(1);
  });

  it('asks for the wallet password before a delete', async () => {
    await renderPage(<CloudBackupPage {...props({ deletePasswordSheet: { ...sheet(), visible: true } })} />);
    expect(screen.getByText('Your wallet password is required to delete a backup from iCloud.')).toBeTruthy();
  });

  it('asks for the wallet password first', async () => {
    await renderPage(<CloudBackupPage {...props({ walletPasswordSheet: { ...sheet(), visible: true } })} />);
    expect(screen.getByText('Enter your wallet password')).toBeTruthy();
  });
});
