import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { ImportMethodScreen } from '../../../../src/containers/onboarding/import-method-screen';
import { SelectAccountsScreen } from '../../../../src/containers/onboarding/select-accounts-screen';
import { WelcomeScreen } from '../../../../src/containers/onboarding/welcome-screen';
import { AppError, AppErrorCode } from '../../../../src/core/errors';
import { AFTER_WALLET_SETUP } from '../../../../src/navigation/onboarding-routes';
import { queryKeys } from '../../../../src/queries/query-keys';
import { CloudBackupFile } from '../../../../src/repositories/cloud-backup/cloud-backup-store';
import { HdAccountPreview } from '../../../../src/services/hd-account-preview';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { createQueryClient, renderScreen, resetStores, setupWallet, TestEnv } from '../../../helpers/render-screen';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../../helpers/test-container';

jest.setTimeout(30_000);

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

const deferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
};

const settle = (): Promise<void> => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));

const settleAll = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await settle();
  }
};

// The availability check answers only when the test resolves it.
const holdAvailability = (env: TestEnv): Deferred<boolean> => {
  const check = deferred<boolean>();

  jest.spyOn(env.cloudBackupStore, 'isAvailable').mockImplementation(() => check.promise);
  return check;
};

// The Drive listing waits for the gate, then answers from the in-memory cloud (or rejects).
const holdListing = (env: TestEnv): Deferred<void> => {
  const gate = deferred<void>();
  const store = env.cloudBackupStore;
  const list = store.list.bind(store);

  jest.spyOn(store, 'list').mockImplementation(async (): Promise<CloudBackupFile[]> => {
    await gate.promise;
    return list();
  });
  return gate;
};

const driveWithBackup = async (): Promise<TestEnv> => {
  const source = await setupWallet(createTestContainer({ cloudBackup: { provider: 'google-drive' } }));

  await source.env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: 'violet orbit lantern 42', confirmPassword: 'violet orbit lantern 42' });
  return createTestContainer({ cloudBackup: { provider: 'google-drive', files: source.env.cloudBackupStore.files } });
};

const pressImport = (): Promise<void> => fireEvent.press(screen.getByRole('button', { name: 'Add an existing wallet' }));

// An earlier Drive lookup left this list cached; the screen refetches it on mount.
const withCachedBackups = async (env: TestEnv, cached: 'empty' | 'current'): Promise<QueryClient> => {
  const client = createQueryClient();

  client.setQueryData(queryKeys.cloudBackupAvailable(), true);

  if (cached === 'empty') {
    client.setQueryData(queryKeys.restorableBackups(false), []);
  }
  else {
    await client.fetchQuery({ queryKey: queryKeys.restorableBackups(false), queryFn: () => env.container.cloudBackupService.findBackups({ interactive: false }) });
  }

  return client;
};

describe('Welcome import while the cloud check is pending', () => {
  beforeEach(resetStores);
  afterEach(async () => {
    jest.useRealTimers();
    await settle();
  });

  it('waits for a pending iCloud check and then opens the chooser', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId('welcome-import').props.accessibilityState).toMatchObject({ busy: true });

    await act(async () => check.resolve(true));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod']]);
  });

  it('goes to the phrase once the pending check finds no cloud', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await act(async () => check.resolve(false));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportWallet']]);
  });

  it('waits for a pending Google Drive listing that holds a backup', async () => {
    const env = await driveWithBackup();
    const gate = holdListing(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await settleAll();
    await pressImport();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await act(async () => gate.resolve());
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod']]);
  });

  it('goes to the phrase once a pending Google Drive listing comes back empty', async () => {
    const env = createTestContainer({ cloudBackup: { provider: 'google-drive' } });
    const gate = holdListing(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await settleAll();
    await pressImport();
    await act(async () => gate.resolve());
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportWallet']]);
  });

  // A failed lookup is not proof there is no backup; the restore page searches again and can retry.
  it('keeps the chooser when the Google Drive listing fails', async () => {
    const env = await driveWithBackup();

    env.cloudBackupStore.failNext(new AppError(AppErrorCode.NETWORK_ERROR, 'offline'));
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await settleAll();
    await pressImport();
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod']]);
  });

  it('skips the chooser when Google Drive reports itself unavailable', async () => {
    const env = createTestContainer({ cloudBackup: { provider: 'google-drive' } });

    env.cloudBackupStore.failNext(new AppError(AppErrorCode.CLOUD_BACKUP_UNAVAILABLE, 'unavailable'));
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await settleAll();
    await pressImport();
    expect(navigation.navigate.mock.calls).toEqual([['ImportWallet']]);
  });

  it('goes to the phrase when the pending availability check fails', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await act(async () => check.reject(new Error('module crashed')));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportWallet']]);
  });

  it('waits for a Google Drive refresh after a cached empty list and opens the chooser once it finds a backup', async () => {
    const env = await driveWithBackup();
    const client = await withCachedBackups(env, 'empty');
    const gate = holdListing(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env, client });

    await settleAll();
    await pressImport();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId('welcome-import').props.accessibilityState).toMatchObject({ busy: true });

    await act(async () => gate.resolve());
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod']]);
  });

  it('goes to the phrase once a Google Drive refresh confirms the cached empty list', async () => {
    const env = createTestContainer({ cloudBackup: { provider: 'google-drive' } });
    const client = await withCachedBackups(env, 'empty');
    const gate = holdListing(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env, client });

    await settleAll();
    await pressImport();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await act(async () => gate.resolve());
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['ImportWallet']]);
  });

  it('opens the chooser without waiting for a Google Drive refresh when the cached list has a backup', async () => {
    const env = await driveWithBackup();
    const client = await withCachedBackups(env, 'current');

    holdListing(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env, client });

    await settleAll();
    await pressImport();
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod']]);
  });

  it.each([
    [true, 'ImportMethod'],
    [false, 'ImportWallet'],
  ])('waits for an availability refresh after a cached unavailable answer (refresh: %s)', async (available, route) => {
    const env = createTestContainer();
    const client = createQueryClient();

    // Older than the availability staleTime, so mounting refetches it.
    client.setQueryData(queryKeys.cloudBackupAvailable(), false, { updatedAt: Date.now() - 120_000 });
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env, client });

    await settleAll();
    await pressImport();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await act(async () => check.resolve(available));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([[route]]);
  });

  it('opens the chooser after a bounded wait and ignores the late answer', async () => {
    jest.useFakeTimers();
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await act(() => jest.advanceTimersByTimeAsync(1_000));
    expect(navigation.navigate).not.toHaveBeenCalled();

    await act(() => jest.advanceTimersByTimeAsync(10_000));
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod']]);
    expect(screen.getByTestId('welcome-import').props.accessibilityState).toMatchObject({ busy: false });

    await act(async () => check.resolve(false));
    await act(() => jest.advanceTimersByTimeAsync(1_000));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('waits again after coming back while the check is still pending', async () => {
    jest.useFakeTimers();
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await act(() => jest.advanceTimersByTimeAsync(10_000));
    await act(async () => navigation.emit('blur'));
    await act(async () => navigation.emit('focus'));

    await pressImport();
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('welcome-import').props.accessibilityState).toMatchObject({ busy: true });

    await act(async () => check.resolve(false));
    await act(() => jest.advanceTimersByTimeAsync(100));
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod'], ['ImportWallet']]);
  });

  it('navigates once when import is pressed again while waiting', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await pressImport();
    await act(async () => check.resolve(true));
    await settleAll();
    await pressImport();
    expect(navigation.navigate.mock.calls).toEqual([['ImportMethod'], ['ImportMethod']]);
  });

  it('does not navigate when the answer arrives after the screen lost focus', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await act(async () => navigation.emit('blur'));
    await act(async () => check.resolve(true));
    await settleAll();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('does not navigate when the answer arrives after the screen is gone', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation, unmount } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await unmount();
    await act(async () => check.resolve(true));
    await settleAll();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('drops the pending import when the user creates a wallet instead', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(WelcomeScreen, { env });

    await pressImport();
    await fireEvent.press(screen.getByRole('button', { name: 'Create a wallet' }));
    await act(async () => check.resolve(true));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['BackupMethod']]);
  });
});

describe('Import chooser while the cloud check is pending', () => {
  beforeEach(resetStores);
  afterEach(settle);

  it('shows the restore option once the pending check finds the cloud, without navigating', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(ImportMethodScreen, { env });

    expect(screen.queryByTestId('import-method-cloud')).toBeNull();
    await act(async () => check.resolve(true));
    expect(await screen.findByTestId('import-method-cloud')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('keeps the restore option when the Google Drive listing fails', async () => {
    const env = createTestContainer({ cloudBackup: { provider: 'google-drive' } });

    env.cloudBackupStore.failNext(new AppError(AppErrorCode.STORAGE_ERROR, 'timed out'));
    await renderScreen(ImportMethodScreen, { env });
    expect(await screen.findByTestId('import-method-cloud')).toBeTruthy();
  });

  it('shows the restore option once a pending Google Drive listing finds a backup', async () => {
    const env = await driveWithBackup();
    const gate = holdListing(env);

    await renderScreen(ImportMethodScreen, { env });
    await settleAll();
    expect(screen.queryByTestId('import-method-cloud')).toBeNull();
    await act(async () => gate.resolve());
    expect(await screen.findByTestId('import-method-cloud')).toBeTruthy();
  });
});

describe('Select accounts while the cloud check is pending', () => {
  beforeEach(() => {
    resetStores();
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
  });
  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await settle();
  });

  const addressesOf = async (env: TestEnv, count: number): Promise<string[]> => {
    const preview = new HdAccountPreview(TEST_MNEMONIC, env.container.chainRegistry, env.container.networkService.getCurrentNetwork());
    const candidates = await preview.derive(0, count);

    preview.destroy();
    return candidates.map(candidate => candidate.address);
  };

  const waitForContinue = async (): Promise<void> => {
    await screen.findByTestId('select-account-4');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
  };

  const pressContinue = async (): Promise<void> => {
    await waitForContinue();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
  };

  it('waits for a pending check before offering the cloud backup', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await pressContinue();
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().hdIndexes).toEqual([0]);

    await act(async () => check.resolve(true));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([['BackupMethod', { imported: true }]]);
  });

  it('skips the backup step once the pending check finds no cloud', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await pressContinue();
    await act(async () => check.resolve(false));
    await settleAll();
    expect(navigation.navigate.mock.calls).toEqual([[AFTER_WALLET_SETUP]]);
  });

  it('keeps the selection made at Continue while waiting', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await pressContinue();
    await fireEvent.press(screen.getByTestId('select-account-1'));
    expect(screen.getByTestId('select-account-1').props.accessibilityState?.checked).toBe(false);
    expect(screen.getByTestId('select-accounts-submit').props.accessibilityState).toMatchObject({ busy: true });

    await act(async () => check.resolve(true));
    await settleAll();
    expect(useOnboardingStore.getState().hdIndexes).toEqual([0]);
    expect(navigation.navigate.mock.calls).toEqual([['BackupMethod', { imported: true }]]);
  });

  it('keeps the backup step after a bounded wait and ignores the late answer', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await waitForContinue();
    jest.useFakeTimers();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await act(() => jest.advanceTimersByTimeAsync(1_000));
    expect(navigation.navigate).not.toHaveBeenCalled();
    await act(() => jest.advanceTimersByTimeAsync(10_000));
    expect(navigation.navigate.mock.calls).toEqual([['BackupMethod', { imported: true }]]);

    await act(async () => check.resolve(false));
    await act(() => jest.advanceTimersByTimeAsync(1_000));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('does not load more accounts while Continue is waiting', async () => {
    const env = createTestContainer();
    const addresses = await addressesOf(env, 10);

    env.gno.state.balances[addresses[7]] = '1ugnot';
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await pressContinue();
    await fireEvent.press(screen.getByRole('button', { name: 'Load 5 more' }));
    await settleAll();
    expect(screen.queryByTestId('select-account-5')).toBeNull();

    await act(async () => check.resolve(true));
    await settleAll();
    expect(useOnboardingStore.getState().hdIndexes).toEqual([0]);
    expect(navigation.navigate.mock.calls).toEqual([['BackupMethod', { imported: true }]]);
  });

  it('holds Continue until a requested page and its balances have loaded', async () => {
    const env = createTestContainer();
    const addresses = await addressesOf(env, 10);
    const page = deferred<void>();
    const derive = HdAccountPreview.prototype.derive;

    env.gno.state.balances[addresses[7]] = '1ugnot';
    jest.spyOn(HdAccountPreview.prototype, 'derive').mockImplementation(async function (this: HdAccountPreview, from, count) {
      if (from > 0) {
        await page.promise;
      }

      return derive.call(this, from, count);
    });
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await waitForContinue();
    await fireEvent.press(screen.getByRole('button', { name: 'Load 5 more' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await fireEvent.press(screen.getByTestId('select-accounts-submit'));
    expect(useOnboardingStore.getState().hdIndexes).toBeNull();

    await act(async () => page.resolve());
    await waitFor(() => expect(screen.getByTestId('select-account-7').props.accessibilityState?.checked).toBe(true));
    await pressContinue();
    await act(async () => check.resolve(true));
    await settleAll();
    expect(useOnboardingStore.getState().hdIndexes).toEqual([0, 7]);
    expect(navigation.navigate.mock.calls).toEqual([['BackupMethod', { imported: true }]]);
  });

  it('does not navigate when the answer arrives after leaving the screen', async () => {
    const env = createTestContainer();
    const check = holdAvailability(env);
    const { navigation } = await renderScreen(SelectAccountsScreen, { env });

    await pressContinue();
    await act(async () => navigation.emit('blur'));
    await act(async () => check.resolve(true));
    await settleAll();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });
});
