import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { RestoreBackupPasswordScreen } from '../../../src/containers/onboarding/restore-backup-password-screen';
import { RestoreBackupScreen } from '../../../src/containers/onboarding/restore-backup-screen';
import { RestoreWalletsScreen } from '../../../src/containers/onboarding/restore-wallets-screen';
import { RestorableBackup } from '../../../src/services/cloud-backup.service';
import { useOnboardingStore } from '../../../src/stores/onboarding.store';
import { formatAddress } from '../../../src/utils/address';
import { createQueryClient, renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const BACKUP_PASSWORD = 'violet orbit lantern 42';
const PRIVATE_KEY = '1'.repeat(64);

// A backup made on another device, copied into a fresh device's cloud store.
const createEnvWithBackup = async (options: { privateKey?: boolean } = {}) => {
  const source = await setupWallet();

  if (options.privateKey) {
    await source.env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
  }

  await source.env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
  const env = createTestContainer();

  source.env.cloudBackupStore.files.forEach((file, name) => env.cloudBackupStore.files.set(name, file));
  return { env, address: source.address };
};

const findOnly = async (env: ReturnType<typeof createTestContainer>): Promise<RestorableBackup> => (await env.container.cloudBackupService.findBackups())[0];

describe('RestoreBackupScreen', () => {
  beforeEach(resetStores);

  it('searches, then goes straight to the password of the only backup', async () => {
    const { env } = await createEnvWithBackup();
    const backup = await findOnly(env);
    const { navigation } = await renderScreen(RestoreBackupScreen, { env });

    expect(screen.getByText('Searching for backups…')).toBeTruthy();
    expect(screen.getByTestId('restore-backup-searching')).toBeTruthy();
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('RestoreBackupPassword', { backup }));
  });

  describe('on return with a single backup cached from the last visit', () => {
    // The first visit finds one backup and moves on; the user then comes back to this screen.
    const revisit = async () => {
      const { env } = await createEnvWithBackup();
      const client = createQueryClient();
      const first = await renderScreen(RestoreBackupScreen, { env, client });

      await waitFor(() => expect(first.navigation.replace).toHaveBeenCalledTimes(1));
      await first.unmount();

      const find = env.container.cloudBackupService.findBackups.bind(env.container.cloudBackupService);
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });

      jest.spyOn(env.container.cloudBackupService, 'findBackups').mockImplementation(async (...args) => {
        await held;
        return find(...args);
      });
      return { env, client, release, find };
    };

    afterEach(() => jest.restoreAllMocks());

    it('waits for the new search and lists a backup it adds', async () => {
      const { env, client, release } = await revisit();

      env.cloudBackupStore.files.set(`adena-backup-${'2'.repeat(32)}.json`, { contents: 'garbage', modifiedAt: 1 });
      const { navigation } = await renderScreen(RestoreBackupScreen, { env, client });

      expect(screen.getByTestId('restore-backup-searching')).toBeTruthy();
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 50));
      });
      expect(navigation.replace).not.toHaveBeenCalled();

      await act(async () => release());
      expect(await screen.findByText('Select a backup to restore')).toBeTruthy();
      expect(screen.getByText('Wallet backup')).toBeTruthy();
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('opens the backup the new search still finds', async () => {
      const { env, client, release, find } = await revisit();
      const [backup] = await find();
      const { navigation } = await renderScreen(RestoreBackupScreen, { env, client });

      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 50));
      });
      expect(navigation.replace).not.toHaveBeenCalled();
      await act(async () => release());
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('RestoreBackupPassword', { backup }));
    });

    it('shows a failed search here instead of the cached backup', async () => {
      const { env, client, release } = await revisit();

      env.cloudBackupStore.available = false;
      const { navigation } = await renderScreen(RestoreBackupScreen, { env, client });

      await act(async () => release());
      expect(await screen.findByText('iCloud is not available')).toBeTruthy();
      expect(navigation.replace).not.toHaveBeenCalled();
    });
  });

  it('lists several backups by address and date', async () => {
    const { env, address } = await createEnvWithBackup();
    const [[name, file]] = [...env.cloudBackupStore.files];

    env.cloudBackupStore.files.set(name, { ...file, modifiedAt: new Date(2026, 0, 2, 3, 4).getTime() });
    env.cloudBackupStore.files.set(`adena-backup-${'2'.repeat(32)}.json`, { contents: 'garbage', modifiedAt: new Date(2026, 5, 1, 0, 0).getTime() });
    const { navigation } = await renderScreen(RestoreBackupScreen, { env });

    expect(await screen.findByText('Select a backup to restore')).toBeTruthy();
    expect(screen.getByText('There are multiple recovery phrases backed up to your iCloud.')).toBeTruthy();
    // A file without a readable label still lists, with a generic title.
    expect(screen.getByText('Wallet backup')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: `${formatAddress(address)}, 2026-01-02 03:04` }));
    expect(navigation.navigate).toHaveBeenCalledWith('RestoreBackupPassword', { backup: expect.objectContaining({ fileName: name, address }) });
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('takes a recovery phrase when no backup is found, or searches again', async () => {
    const source = await setupWallet();

    await source.env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });
    const env = createTestContainer();
    const { navigation } = await renderScreen(RestoreBackupScreen, { env });

    expect(await screen.findByText('No backups found')).toBeTruthy();
    expect(screen.getByText('Enter your recovery phrase below, or try searching for backups again.')).toBeTruthy();
    expect(screen.getByTestId('restore-phrase-submit')).toBeDisabled();

    await fireEvent.changeText(screen.getByTestId('restore-phrase-input'), 'abandon abandon abandon');
    await fireEvent.press(screen.getByTestId('restore-phrase-submit'));
    expect(screen.getByText('Check the words and their order.')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByTestId('restore-phrase-input'), ` ${TEST_MNEMONIC.toUpperCase()} `);
    await fireEvent.press(screen.getByTestId('restore-phrase-submit'));
    expect(useOnboardingStore.getState().mnemonic).toBe(TEST_MNEMONIC);
    expect(navigation.navigate).toHaveBeenCalledWith('SelectAccounts');

    // iCloud had not synced yet; searching again finds it.
    source.env.cloudBackupStore.files.forEach((file, name) => env.cloudBackupStore.files.set(name, file));
    await fireEvent.press(screen.getByRole('button', { name: 'Try searching again' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('RestoreBackupPassword', expect.anything()));
  });

  it('shows cloud errors with retry', async () => {
    const env = createTestContainer({ cloudBackup: { available: false } });

    await renderScreen(RestoreBackupScreen, { env });
    expect(await screen.findByText('iCloud is not available')).toBeTruthy();
    env.cloudBackupStore.available = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No backups found')).toBeTruthy();
  });

  it('asks Google Drive for access when opened', async () => {
    const env = createTestContainer({ cloudBackup: { provider: 'google-drive', requiresSignIn: true } });

    await renderScreen(RestoreBackupScreen, { env });
    expect(await screen.findByText('No backups found')).toBeTruthy();
    expect(env.cloudBackupStore.signInCalls).toBe(1);
  });
});

describe('RestoreBackupPasswordScreen', () => {
  beforeEach(resetStores);

  it('decrypts the backup and continues to its wallets', async () => {
    const { env } = await createEnvWithBackup();
    const backup = await findOnly(env);
    const { navigation } = await renderScreen(RestoreBackupPasswordScreen, { env, params: { backup } });

    expect(screen.getByText('Enter backup password')).toBeTruthy();
    expect(screen.getByText('Backup password')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('restore-backup-password'), BACKUP_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('RestoreWallets'));
    expect(useOnboardingStore.getState().restoreBackup?.keyrings[0]).toMatchObject({ mnemonic: TEST_MNEMONIC });
    expect(screen.getByTestId('restore-backup-password').props.value).toBe('');
  });

  // The user backs out while the backup is still decrypting and starts creating a new wallet.
  it.each(['blur', 'unmount'] as const)('drops a backup that finishes opening after the screen lost focus (%s)', async (leave) => {
    const { env } = await createEnvWithBackup();
    const backup = await findOnly(env);
    const open = env.container.cloudBackupService.openBackup.bind(env.container.cloudBackupService);
    let release: () => void = () => undefined;

    jest.spyOn(env.container.cloudBackupService, 'openBackup').mockImplementation(async (...args) => {
      const content = await open(...args);

      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return content;
    });
    const { navigation, unmount } = await renderScreen(RestoreBackupPasswordScreen, { env, params: { backup } });

    await fireEvent.changeText(screen.getByTestId('restore-backup-password'), BACKUP_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 200));
    });

    if (leave === 'blur') {
      await act(() => navigation.emit('blur'));
    }
    else {
      await unmount();
    }

    useOnboardingStore.getState().setMnemonic(TEST_MNEMONIC);
    await act(async () => {
      release();
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(useOnboardingStore.getState()).toMatchObject({ mnemonic: TEST_MNEMONIC, restoreBackup: null });
    expect(navigation.navigate).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it('rejects a wrong backup password', async () => {
    const { env } = await createEnvWithBackup();
    const { navigation } = await renderScreen(RestoreBackupPasswordScreen, { env, params: { backup: await findOnly(env) } });

    await fireEvent.changeText(screen.getByTestId('restore-backup-password'), 'wrong password!');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Incorrect backup password.')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().restoreBackup).toBeNull();
    await fireEvent.changeText(screen.getByTestId('restore-backup-password'), 'x');
    expect(screen.queryByText('Incorrect backup password.')).toBeNull();
  });

  it('reports a damaged file', async () => {
    const env = createTestContainer();

    env.cloudBackupStore.files.set(`adena-backup-${'1'.repeat(32)}.json`, { contents: 'garbage', modifiedAt: 1 });
    await renderScreen(RestoreBackupPasswordScreen, { env, params: { backup: await findOnly(env) } });
    await fireEvent.changeText(screen.getByTestId('restore-backup-password'), BACKUP_PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/This backup file is damaged/)).toBeTruthy();
  });
});

describe('RestoreWalletsScreen', () => {
  beforeEach(resetStores);

  const openBackup = async (options: { privateKey?: boolean } = {}) => {
    const { env, address } = await createEnvWithBackup(options);
    const content = await env.container.cloudBackupService.openBackup((await findOnly(env)).fileName, BACKUP_PASSWORD);

    useOnboardingStore.getState().setRestoreBackup(content);
    return { env, address, content };
  };

  it('asks to confirm the only wallet of a backup', async () => {
    const { env, address } = await openBackup();
    const { navigation } = await renderScreen(RestoreWalletsScreen, { env });

    expect(await screen.findByText('One wallet found')).toBeTruthy();
    expect(screen.getByText(formatAddress(address))).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(useOnboardingStore.getState().restoreKeyringIds).toBeNull();
    expect(navigation.navigate).toHaveBeenCalledWith('PushNotifications');
  });

  it('restores only the wallets left selected', async () => {
    const { env, content } = await openBackup({ privateKey: true });
    const imported = content.keyrings.find(keyring => keyring.type === 'PRIVATE_KEY')!;
    const phrase = content.keyrings.find(keyring => keyring.type === 'HD_WALLET')!;
    const { navigation } = await renderScreen(RestoreWalletsScreen, { env });

    expect(await screen.findByText('Imported')).toBeTruthy();
    expect(screen.getByText('Select wallets to import')).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('0 GNOT')).toHaveLength(2));

    await fireEvent.press(screen.getByTestId(`restore-wallet-${phrase.id}`));
    await fireEvent.press(screen.getByTestId(`restore-wallet-${imported.id}`));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await fireEvent.press(screen.getByTestId(`restore-wallet-${imported.id}`));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(useOnboardingStore.getState().restoreKeyringIds).toEqual([imported.id]);
    expect(navigation.navigate).toHaveBeenCalledWith('PushNotifications');
  });

  it('goes back without a decrypted backup', async () => {
    const { navigation } = await renderScreen(RestoreWalletsScreen);

    expect(navigation.goBack).toHaveBeenCalled();
  });
});
