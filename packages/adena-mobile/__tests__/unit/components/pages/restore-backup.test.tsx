import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import {
  RestoreBackupPage,
  RestoreBackupPageProps,
  RestoreBackupPasswordPage,
  RestoreBackupPasswordPageProps,
  RestoreWalletsPage,
  RestoreWalletsPageProps,
} from '../../../../src/components/pages';
import { renderPage, wrapPage } from './render-page';

const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const props = (overrides: Partial<RestoreBackupPageProps> = {}): RestoreBackupPageProps => ({
  providerName: 'iCloud',
  state: { kind: 'ready', backups: [{ id: 'a', title: 'g1jg8m...fvsqf5', subtitle: '2026-11-24 09:05' }, { id: 'b', title: 'Wallet backup', subtitle: '2026-10-01 10:00' }] },
  onSelect: jest.fn(),
  onRetry: jest.fn(),
  onBack: jest.fn(),
  phraseEntry: { phrase: '', onChangePhrase: jest.fn(), onSubmit: jest.fn() },
  ...overrides,
});

const passwordProps = (overrides: Partial<RestoreBackupPasswordPageProps> = {}): RestoreBackupPasswordPageProps => ({
  password: 'secret',
  onChangePassword: jest.fn(),
  submitting: false,
  onSubmit: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('RestoreBackupPage', () => {
  it('lists the backups to pick from', async () => {
    const page = props({ providerName: 'Google Drive' });

    await renderPage(<RestoreBackupPage {...page} />);
    expect(screen.getByText('Restore a wallet')).toBeTruthy();
    expect(screen.getByText('There are multiple recovery phrases backed up to your Google Drive.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Wallet backup, 2026-10-01 10:00' }));
    expect(page.onSelect).toHaveBeenCalledWith('b');
  });

  it('shows the search, the error and the empty state with a phrase field', async () => {
    await renderPage(<RestoreBackupPage {...props({ state: { kind: 'loading' } })} />);
    expect(screen.getByText('Searching for backups…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();

    const failed = props({ state: { kind: 'error', title: 'Not signed in to Google Drive', description: 'Allow access.' } });

    await renderPage(<RestoreBackupPage {...failed} />);
    expect(screen.getByText('Not signed in to Google Drive')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(failed.onRetry).toHaveBeenCalledTimes(1);

    const entry = { phrase: 'abandon', onChangePhrase: jest.fn(), onSubmit: jest.fn(), error: 'Check the words and their order.' };
    const empty = props({ state: { kind: 'empty' }, phraseEntry: entry });

    await renderPage(<RestoreBackupPage {...empty} />);
    expect(screen.getByText('No backups found')).toBeTruthy();
    expect(screen.getByText('Recovery phrase')).toBeTruthy();
    expect(screen.getByPlaceholderText('Type or paste recovery phrase')).toBeTruthy();
    expect(screen.getByText('Check the words and their order.')).toBeTruthy();
    // Shown in plain text but kept out of autofill and keyboard learning.
    expect(screen.getByTestId('restore-phrase-input').props).toMatchObject({ autoComplete: 'off', autoCorrect: false });
    await fireEvent.press(screen.getByRole('button', { name: 'Try searching again' }));
    expect(empty.onRetry).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(entry.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('masks a typed phrase while hidden', async () => {
    const entry = { phrase: 'abandon', onChangePhrase: jest.fn(), onSubmit: jest.fn(), hidden: true, onReveal: jest.fn() };

    await renderPage(<RestoreBackupPage {...props({ state: { kind: 'empty' }, phraseEntry: entry })} />);
    expect(screen.queryByTestId('restore-phrase-input')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Show' }));
    expect(entry.onReveal).toHaveBeenCalledTimes(1);
  });
});

describe('RestoreBackupPasswordPage', () => {
  it('keeps the backup password out of password managers', async () => {
    await renderPage(<RestoreBackupPasswordPage {...passwordProps()} />);
    expect(screen.getByText('Enter backup password')).toBeTruthy();
    expect(screen.getByTestId('restore-backup-password').props).toMatchObject({ textContentType: 'none', autoComplete: 'off', importantForAutofill: 'noExcludeDescendants' });
    expect(screen.getByRole('button', { name: 'Show' })).toBeTruthy();
  });

  it('offers the other versions only after a hint', async () => {
    const versions = [{ id: 'v2', label: 'Revision 2', description: 'Latest' }, { id: 'v1', label: 'Revision 1' }];
    const page = passwordProps({ versions, selectedVersionId: 'v2' });
    const { rerender } = await renderPage(<RestoreBackupPasswordPage {...page} />);

    expect(screen.queryByTestId('restore-backup-choose-version')).toBeNull();

    const hinted = passwordProps({ versions, selectedVersionId: 'v2', error: 'Incorrect backup password.', canChooseVersion: true, showOlderVersionHint: true, onOpenVersions: jest.fn() });

    await rerender(wrapPage(<RestoreBackupPasswordPage {...hinted} />));
    expect(screen.getByText('Try an older version')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Choose another version' }));
    expect(hinted.onOpenVersions).toHaveBeenCalledTimes(1);

    const picking = passwordProps({ versions, selectedVersionId: 'v2', versionSheetVisible: true, onSelectVersion: jest.fn() });

    await rerender(wrapPage(<RestoreBackupPasswordPage {...picking} />));
    await fireEvent.press(screen.getByRole('radio', { name: 'Revision 1' }));
    expect(picking.onSelectVersion).toHaveBeenCalledWith('v1');

    await rerender(wrapPage(<RestoreBackupPasswordPage {...passwordProps({ versions, selectedVersionId: 'v1', canChooseVersion: true })} />));
    expect(screen.getByText('Opening Revision 1')).toBeTruthy();
    // The picker stays after the hint is gone, so another version can still be chosen.
    expect(screen.queryByText('Try an older version')).toBeNull();
    expect(screen.getByRole('button', { name: 'Choose another version' })).toBeTruthy();
  });
});

describe('RestoreWalletsPage', () => {
  const wallets = [
    { id: 'k1', name: 'Account 1', address: ADDRESS, balance: '1 GNOT', selected: true },
    { id: 'k2', name: 'Imported', address: ADDRESS, balance: undefined, selected: false },
  ];

  it('picks wallets and keeps Continue off with none', async () => {
    const page: RestoreWalletsPageProps = { wallets, onToggle: jest.fn(), onSubmit: jest.fn(), onBack: jest.fn() };

    await renderPage(<RestoreWalletsPage {...page} />);
    expect(screen.getByText('Select wallets to import')).toBeTruthy();
    expect(screen.getByText('1 GNOT')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: `Imported, ${ADDRESS}` }).props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(screen.getByRole('checkbox', { name: `Imported, ${ADDRESS}` }));
    expect(page.onToggle).toHaveBeenCalledWith('k2');

    await renderPage(<RestoreWalletsPage {...page} wallets={wallets.map(wallet => ({ ...wallet, selected: false }))} />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('asks to confirm a single wallet, and waits while wallets are derived', async () => {
    await renderPage(<RestoreWalletsPage wallets={[wallets[0]]} onToggle={jest.fn()} onSubmit={jest.fn()} onBack={jest.fn()} />);
    expect(screen.getByText('One wallet found')).toBeTruthy();
    expect(screen.getByText('Please confirm that the wallet below is the one you’d like to import.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();

    await renderPage(<RestoreWalletsPage onToggle={jest.fn()} onSubmit={jest.fn()} onBack={jest.fn()} />);
    expect(screen.getByTestId('restore-wallets-loading')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });
});
