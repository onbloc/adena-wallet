import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { CloudBackupScreen } from '../../../src/containers/main/cloud-backup-screen';
import { AppError, AppErrorCode } from '../../../src/core/errors';
import { KeyringType } from '../../../src/crypto/keyring';
import { backupFileName, backupVersionFileName, CloudBackupProvider, parseBackupFileName } from '../../../src/repositories/cloud-backup/cloud-backup-store';
import { NativeCloudBackupStore } from '../../../src/repositories/cloud-backup/native-cloud-backup-store';
import { createFakeNativeCloudBackup } from '../../helpers/fake-native-cloud-backup';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';
import { createTestContainer, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';
// Sheets finish their exit before the next step runs.
const AFTER_SHEET = { timeout: 3000 };

// Without a backup the page asks first; Continue leads to the wallet password.
const startBackup = async (): Promise<void> => {
  await screen.findByText('Back up recovery phrase to iCloud?');
  await fireEvent.press(screen.getByTestId('cloud-backup-start-continue'));
  await screen.findByTestId('password-sheet-input', undefined, AFTER_SHEET);
};

const enterWalletPassword = async (password = TEST_PASSWORD): Promise<void> => {
  await fireEvent.changeText(await screen.findByTestId('password-sheet-input', undefined, AFTER_SHEET), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
};

// The password, then its confirmation on the next step.
const choosePassword = async (password = BACKUP_PASSWORD): Promise<void> => {
  await fireEvent.changeText(await screen.findByTestId('backup-password-input'), password);
  await fireEvent.press(screen.getByTestId('backup-password-submit'));
};

const confirmPassword = async (confirm = BACKUP_PASSWORD): Promise<void> => {
  await fireEvent.changeText(await screen.findByTestId('backup-password-confirm'), confirm);
  await fireEvent.press(screen.getByTestId('backup-password-submit'));
};

const acknowledgeSave = async (): Promise<void> => {
  await screen.findByText('Save this password');
  await fireEvent.press(screen.getByRole('checkbox'));
  await fireEvent.press(screen.getByTestId('save-password-continue'));
};

const enterBackupPassword = async (password = BACKUP_PASSWORD): Promise<void> => {
  await choosePassword(password);
  await confirmPassword(password);
  await acknowledgeSave();
};

const BACKED_UP = /^By having your recovery phrase backed up to iCloud/;

describe('CloudBackupScreen', () => {
  beforeEach(resetStores);

  it('asks before a first backup, then backs up after the wallet password and a new backup password', async () => {
    const { env } = await setupWallet();

    await renderScreen(CloudBackupScreen, { env });
    expect(await screen.findByText('Back up to iCloud')).toBeTruthy();
    expect(screen.getByText(/^Setting a password will encrypt your recovery phrase backup/)).toBeTruthy();
    expect(screen.getByText(/^You haven’t backed up your recovery phrase to iCloud yet/)).toBeTruthy();
    await startBackup();
    await enterWalletPassword();
    expect(await screen.findByText('Create your recovery password')).toBeTruthy();
    await choosePassword();
    expect(await screen.findByText('Confirm your backup password')).toBeTruthy();
    await confirmPassword();
    // Nothing is written before the user acknowledges the password cannot be reset.
    expect(env.cloudBackupStore.files.size).toBe(0);
    await acknowledgeSave();

    expect(await screen.findByText('Backed up to iCloud', undefined, AFTER_SHEET)).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(1);
    expect(toastMessage()).toBeUndefined();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText(BACKED_UP)).toBeTruthy();
    expect(screen.getByLabelText('Recovery phrase, Backed up')).toBeTruthy();
  });

  it('opens the password step from the page after the question was closed', async () => {
    const { env } = await setupWallet();

    await renderScreen(CloudBackupScreen, { env });
    await screen.findByText('Back up recovery phrase to iCloud?');
    await fireEvent.press(screen.getByTestId('cloud-backup-start-cancel'));
    expect(screen.queryByTestId('password-sheet-input')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    expect(await screen.findByTestId('password-sheet-input')).toBeTruthy();
  });

  it('goes straight to the password from the backup flow and returns Home when done', async () => {
    const { env } = await setupWallet();
    const { navigation } = await renderScreen(CloudBackupScreen, { env, params: { start: true } });

    await enterWalletPassword();
    expect(screen.queryByText('Back up recovery phrase to iCloud?')).toBeNull();
    await enterBackupPassword();
    expect(await screen.findByText('Backed up to iCloud', undefined, AFTER_SHEET)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.popTo).toHaveBeenCalledWith('Main');
  });

  it('takes the wallet password from biometrics first, and never for the backup password', async () => {
    const { env } = await setupWallet();

    await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
    await renderScreen(CloudBackupScreen, { env });
    await startBackup().catch(() => undefined);

    expect(await screen.findByText('Create your recovery password', undefined, AFTER_SHEET)).toBeTruthy();
    // The released wallet password is checked against the backup password like a typed one.
    await choosePassword(TEST_PASSWORD);
    expect(await screen.findByText('Use a different password from your wallet password')).toBeTruthy();
    await enterBackupPassword();
    expect(await screen.findByText('Backed up to iCloud', undefined, AFTER_SHEET)).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(1);
  });

  it('deletes a backup with biometrics first', async () => {
    const { env } = await setupWallet();

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
    await renderScreen(CloudBackupScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete backup' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Back up to iCloud')).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(0);
  });

  it('rejects a wrong wallet password in the sheet', async () => {
    const { env } = await setupWallet();

    await renderScreen(CloudBackupScreen, { env });
    await startBackup();
    await enterWalletPassword('wrong password!');
    expect(await screen.findByText('Incorrect password.')).toBeTruthy();
    expect(screen.queryByText('Create your recovery password')).toBeNull();
  });

  it('places backup password problems next to the right step', async () => {
    const { env } = await setupWallet();

    await renderScreen(CloudBackupScreen, { env });
    await startBackup();
    await enterWalletPassword();
    await choosePassword('short');
    expect(await screen.findByText('Backup password must be 12~256 characters')).toBeTruthy();
    await choosePassword(TEST_PASSWORD);
    expect(await screen.findByText('Use a different password from your wallet password')).toBeTruthy();
    await choosePassword();
    await confirmPassword('something else 1');
    expect(await screen.findByText('Passwords do not match')).toBeTruthy();
    // Back from the confirmation returns to the password, not out of the backup.
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('Create your recovery password')).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(0);
  });

  it('rates the backup password against the backup policy, not the wallet one', async () => {
    const { env } = await setupWallet();

    await renderScreen(CloudBackupScreen, { env });
    await startBackup();
    await enterWalletPassword();
    // A valid wallet password (zxcvbn 2) reads as too weak here and is refused.
    await fireEvent.changeText(await screen.findByTestId('backup-password-input'), 'sunshine2024!');
    expect(screen.getByText('This password is too weak')).toBeTruthy();
    expect(screen.getByTestId('backup-password-input').props.textContentType).toBe('none');
    expect(screen.getByTestId('backup-password-input').props.autoComplete).toBe('off');
    expect(screen.getByTestId('backup-password-input').props.importantForAutofill).toBe('noExcludeDescendants');
    await fireEvent.press(screen.getByTestId('backup-password-submit'));
    expect(await screen.findByText('Backup password is too easy to guess. Add more unrelated words or characters.')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('backup-password-input'), 'tangerine kayak');
    expect(screen.getByText('This is a good password')).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(0);
  });

  it('shows a cloud failure and returns to the previous state', async () => {
    const { env } = await setupWallet();

    await renderScreen(CloudBackupScreen, { env });
    await startBackup();
    await enterWalletPassword();
    env.cloudBackupStore.failNext(new AppError(AppErrorCode.CLOUD_BACKUP_QUOTA));
    await enterBackupPassword();

    expect(await screen.findByText('iCloud storage is full', undefined, AFTER_SHEET)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create a password' })).toBeTruthy();
  });

  it('drops the password step on back and when the app goes to the background', async () => {
    const { env } = await setupWallet();
    const listeners: ((state: string) => void)[] = [];

    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }) as never);
    const { navigation } = await renderScreen(CloudBackupScreen, { env });

    await startBackup();
    await enterWalletPassword();
    await screen.findByText('Create your recovery password');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText('Create your recovery password')).toBeNull();
    expect(navigation.goBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    await enterWalletPassword();
    await screen.findByText('Create your recovery password');
    await act(async () => listeners.forEach(listener => listener('background')));
    expect(screen.queryByText('Create your recovery password')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  // Google's consent screen puts the app in the background while the backup runs.
  it.each([
    ['a refused sign-in', new AppError(AppErrorCode.USER_REJECTED), 'Not signed in to iCloud'],
    ['a backup changed elsewhere', new AppError(AppErrorCode.BACKUP_CONFLICT, 'The backup was changed on another device.'), 'The backup was changed on another device.'],
  ])('reports %s after the background dropped the password step, until the next attempt', async (_name, error, text) => {
    const { env } = await setupWallet();
    const listeners: ((state: string) => void)[] = [];

    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }) as never);
    let fail: () => void = () => undefined;
    const create = jest.spyOn(env.container.cloudBackupService, 'createBackup').mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = (): void => reject(error);
    }));

    await renderScreen(CloudBackupScreen, { env });
    await startBackup();
    await enterWalletPassword();
    await enterBackupPassword();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1), AFTER_SHEET);
    await act(async () => listeners.forEach(listener => listener('background')));
    expect(screen.queryByText('Confirm your backup password')).toBeNull();

    // A form opened meanwhile is kept, and the late failure shows under it.
    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    await enterWalletPassword();
    await screen.findByText('Create your recovery password');
    await act(async () => fail());
    expect(screen.getByText('Create your recovery password')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText(text)).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    await enterWalletPassword();
    await screen.findByText('Create your recovery password');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText(text)).toBeNull();
    jest.restoreAllMocks();
  });

  it('stops the Home reminder once the backup is in the cloud', async () => {
    const { env, account } = await setupWallet();

    env.container.backupReminder.require(account.keyringId);
    await renderScreen(CloudBackupScreen, { env, params: { start: true } });
    await enterWalletPassword();
    await enterBackupPassword();
    await screen.findByText('Backed up to iCloud', undefined, AFTER_SHEET);

    expect(env.container.backupReminder.getKeyringId()).toBeNull();
  });

  // The cloud no longer holds the copy this device wrote, so the wallet is not confirmed recoverable.
  it.each([
    ['rolled back to an older version', 'Older backup found', (files: Map<string, { contents: string; modifiedAt: number }>): void => {
      const newest = [...files.keys()].sort((a, b) => (parseBackupFileName(b)?.revision ?? 0) - (parseBackupFileName(a)?.revision ?? 0))[0];

      files.delete(newest);
    }],
    ['unreadable', 'Backup can\'t be read', (files: Map<string, { contents: string; modifiedAt: number }>): void => {
      const [[name, file]] = [...files];

      files.set(name.replace('.1-', '.5-'), file);
    }],
  ])('keeps the Home reminder while the cloud copy is %s', async (_case, title, change) => {
    let clock = 1_700_000_000_000;
    const { env, account } = await setupWallet(createTestContainer({ now: () => clock }));

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    clock += 1000;
    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    change(env.cloudBackupStore.files);
    env.container.backupReminder.require(account.keyringId);
    await renderScreen(CloudBackupScreen, { env });

    expect((await screen.findAllByText(title)).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Back up again' })).toBeTruthy();
    expect(env.container.backupReminder.getKeyringId()).toBe(account.keyringId);
  });

  it('keeps nothing from a wallet password check or a save reminder cut short by the background', async () => {
    const { env } = await setupWallet();
    const listeners: ((state: string) => void)[] = [];

    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }) as never);
    const verify = env.container.cloudBackupService.verifyWalletPassword.bind(env.container.cloudBackupService);
    let release: () => void = () => undefined;
    const held = jest.spyOn(env.container.cloudBackupService, 'verifyWalletPassword').mockImplementationOnce(async (password) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return verify(password);
    });

    await renderScreen(CloudBackupScreen, { env });
    await startBackup();
    await enterWalletPassword();
    await act(async () => listeners.forEach(listener => listener('background')));
    await act(async () => release());
    expect(held).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Create your recovery password')).toBeNull();

    // Continue on the reminder, then the background before the sheet finished leaving.
    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    await enterWalletPassword();
    await choosePassword();
    await confirmPassword();
    await acknowledgeSave();
    await act(async () => listeners.forEach(listener => listener('background')));

    // The next reminder closed with Back must not back up.
    await fireEvent.press(screen.getByRole('button', { name: 'Create a password' }));
    await enterWalletPassword();
    await choosePassword();
    await confirmPassword();
    await screen.findByText('Save this password');
    await fireEvent.press(screen.getByTestId('save-password-back'));
    await act(() => new Promise(resolve => setTimeout(resolve, 600)));

    expect(env.cloudBackupStore.files.size).toBe(0);
    expect(screen.getByText('Confirm your backup password')).toBeTruthy();
    jest.restoreAllMocks();
  });

  it('shows an outdated backup and backs up again', async () => {
    const { env, account } = await setupWallet();

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);
    await renderScreen(CloudBackupScreen, { env });

    expect(await screen.findByText('Accounts changed since your last backup')).toBeTruthy();
    // Only a missing backup prompts on arrival.
    expect(screen.queryByText('Back up recovery phrase to iCloud?')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back up again' }));
    await enterWalletPassword();
    await enterBackupPassword();
    expect(await screen.findByText('Backed up to iCloud', undefined, AFTER_SHEET)).toBeTruthy();
  });

  it('deletes the backup after confirmation and keeps the wallet', async () => {
    const { env } = await setupWallet();

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    await renderScreen(CloudBackupScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete backup' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));
    await fireEvent.changeText(await screen.findByTestId('password-sheet-input'), 'wrong password!');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Incorrect password.')).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(1);
    await fireEvent.changeText(screen.getByTestId('password-sheet-input'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Back up to iCloud')).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(0);
    expect(await env.container.walletService.getStatus()).toBe('unlocked');
  });

  it('reports a failed delete', async () => {
    const { env } = await setupWallet();

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    await renderScreen(CloudBackupScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete backup' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));
    await fireEvent.changeText(await screen.findByTestId('password-sheet-input'), TEST_PASSWORD);
    env.cloudBackupStore.failNext(new AppError(AppErrorCode.NETWORK_ERROR));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Can\'t reach iCloud')).toBeTruthy();
    expect(env.cloudBackupStore.files.size).toBe(1);
  });

  it('reports a delete iCloud has not synced yet instead of showing it as deleted', async () => {
    const fake = createFakeNativeCloudBackup();
    const { env } = await setupWallet(createTestContainer({ cloudBackupStoreOverride: new NativeCloudBackupStore(fake.native, CloudBackupProvider.ICLOUD) }));

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    const [fileName] = [...fake.files.keys()];

    fake.syncing.add(fileName);
    await renderScreen(CloudBackupScreen, { env });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete backup' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));
    await fireEvent.changeText(await screen.findByTestId('password-sheet-input'), TEST_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Can\'t reach iCloud')).toBeTruthy();
    expect(toastMessage()).not.toBe('Backup deleted from iCloud');
    expect(screen.getByText(BACKED_UP)).toBeTruthy();
    expect(fake.files.has(fileName)).toBe(true);
  });

  it('shows only this wallet\'s backup status, not other backups in the account', async () => {
    const { env } = await setupWallet();
    const other = backupFileName('9'.repeat(32));

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    env.cloudBackupStore.files.set(other, { contents: '{}', modifiedAt: 1 });
    await renderScreen(CloudBackupScreen, { env });

    expect(await screen.findByText(BACKED_UP)).toBeTruthy();
    expect(screen.queryByText('Backups in this account')).toBeNull();
    expect(screen.getAllByRole('button', { name: /Delete/ })).toHaveLength(1);
  });

  it('warns about a backup updated on another device and replaces it only after confirmation', async () => {
    const { env } = await setupWallet();

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    const [[, file]] = [...env.cloudBackupStore.files];
    const envelope = JSON.parse(file.contents);
    const name = backupVersionFileName(envelope.backupId, 2, 'b'.repeat(16));

    // Another device wrote revision 2 (only the header matters for the status check).
    env.cloudBackupStore.files.set(name, { ...file, contents: JSON.stringify({ ...envelope, revision: 2, createdAt: envelope.createdAt + 1 }) });
    await renderScreen(CloudBackupScreen, { env });

    expect((await screen.findAllByText('Updated on another device')).length).toBeGreaterThan(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Back up again' }));
    await enterWalletPassword();
    await enterBackupPassword();
    expect(await screen.findByText('Replace the backup?', undefined, AFTER_SHEET)).toBeTruthy();
    expect(JSON.parse(env.cloudBackupStore.files.get(name)!.contents).revision).toBe(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Replace' }));

    expect(await screen.findByText('Backed up to iCloud')).toBeTruthy();
    expect(JSON.parse(env.cloudBackupStore.files.get(name)!.contents).revision).toBe(2);
    expect([...env.cloudBackupStore.files.values()].map(stored => JSON.parse(stored.contents).revision)).toContain(3);
  });

  it('shows an unavailable cloud and retries', async () => {
    const { env } = await setupWallet();

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    env.cloudBackupStore.available = false;
    await renderScreen(CloudBackupScreen, { env });

    expect(await screen.findByText('iCloud is not available')).toBeTruthy();
    env.cloudBackupStore.available = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(BACKED_UP)).toBeTruthy();
  });

  it('asks for Google Drive access when retrying a signed-out status check', async () => {
    const env = createTestContainer({ cloudBackup: { provider: 'google-drive' } });

    await setupWallet(env);
    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    env.cloudBackupStore.signedIn = false;
    await renderScreen(CloudBackupScreen, { env });

    expect(await screen.findByText('Not signed in to Google Drive')).toBeTruthy();
    expect(screen.getByText('Google Drive backup')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText(/^By having your recovery phrase backed up to Google Drive/)).toBeTruthy());
    expect(env.cloudBackupStore.signInCalls).toBeGreaterThan(1);
  });

  // iCloud uploads in the background: a local copy is not reported as backed up.
  it('shows an upload still running instead of success, and confirms it on focus', async () => {
    const env = createTestContainer({ cloudBackup: { backgroundUploads: true } });

    await setupWallet(env);
    const { navigation } = await renderScreen(CloudBackupScreen, { env });

    await startBackup();
    await enterWalletPassword();
    await enterBackupPassword();

    expect(await screen.findByText(/is not in iCloud yet/, undefined, AFTER_SHEET)).toBeTruthy();
    expect(screen.queryByText('Backed up to iCloud')).toBeNull();
    expect(screen.getByLabelText('Recovery phrase, Uploading')).toBeTruthy();
    expect(toastMessage()).toBeUndefined();
    expect(env.container.cloudBackupService.getLocalStatus()).toMatchObject({ uploading: {} });

    await act(() => navigation.emit('focus'));
    expect(await screen.findByText(/is not in iCloud yet/)).toBeTruthy();
    expect(toastMessage()).toBeUndefined();

    env.cloudBackupStore.finishUpload([...env.cloudBackupStore.files.keys()][0]);
    await act(() => navigation.emit('focus'));
    expect(await screen.findByText(BACKED_UP)).toBeTruthy();
    expect(screen.getByLabelText('Recovery phrase, Backed up')).toBeTruthy();
    expect(toastMessage()).toBe('Backed up to iCloud');
  });

  it('shows an upload error after returning to the foreground and checks again', async () => {
    const env = createTestContainer({ cloudBackup: { backgroundUploads: true } });
    const listeners: ((state: string) => void)[] = [];

    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }) as never);
    await setupWallet(env);
    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    const [name] = [...env.cloudBackupStore.files.keys()];

    await renderScreen(CloudBackupScreen, { env });
    expect(await screen.findByText(/is not in iCloud yet/)).toBeTruthy();

    env.cloudBackupStore.failUpload(name, new AppError(AppErrorCode.CLOUD_BACKUP_QUOTA, 'iCloud storage is full'));
    await act(async () => listeners.forEach(listener => listener('active')));
    expect(await screen.findByText('Couldn\'t upload to iCloud yet')).toBeTruthy();
    expect(screen.getByText(/Free up iCloud storage/)).toBeTruthy();
    expect(env.container.cloudBackupService.getLocalStatus()).toMatchObject({ uploading: {} });

    env.cloudBackupStore.finishUpload(name);
    await fireEvent.press(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/^By having your recovery phrase backed up to iCloud/)).toBeTruthy();
    jest.restoreAllMocks();
  });
});
