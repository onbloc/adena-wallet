import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { CreatePasswordPageProps } from '../../../../src/components/pages';
import { CreatePasswordScreen } from '../../../../src/containers/onboarding/create-password-screen';
import { BACKUP_COMPLETE_MS } from '../../../../src/containers/onboarding/create-password-screen/create-password-screen';
import { AppError, AppErrorCode } from '../../../../src/core/errors';
import { BiometryKind } from '../../../../src/security/secure-store';
import { ENABLE_BIOMETRICS_PROMPT } from '../../../../src/services/wallet.service';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { SessionStatus, useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { createWrapper } from '../../../helpers/query-wrapper';
import { TEST_MNEMONIC, TEST_PASSWORD } from '../../../helpers/test-container';
import { wrapPage } from '../../components/pages/render-page';

type CreatePasswordProps = Parameters<typeof CreatePasswordScreen>[0];

const mockPage: { props?: CreatePasswordPageProps } = {};

jest.mock('../../../../src/components/pages', () => {
  const actual = jest.requireActual('../../../../src/components/pages');

  return {
    ...actual,
    CreatePasswordPage: (props: CreatePasswordPageProps) => {
      mockPage.props = props;
      return actual.CreatePasswordPage(props);
    },
  };
});

const typePasswords = async (): Promise<void> => {
  await fireEvent.changeText(screen.getByTestId('password-input'), TEST_PASSWORD);
  await fireEvent.changeText(screen.getByTestId('password-confirm'), TEST_PASSWORD);
};

// fireEvent would wait for the pending submit, so the press is not awaited.
const pressSubmit = (): Promise<void> => act(async () => {
  fireEvent.press(screen.getByTestId('password-submit'));
});

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

describe('CreatePasswordScreen', () => {
  const walletService = {
    createWallet: jest.fn(),
    enableBiometricUnlock: jest.fn(),
    enableAllBiometrics: jest.fn(),
    getStatus: jest.fn(),
    lock: jest.fn(),
    getBiometryKind: jest.fn(),
    isBiometricUnlockEnabled: jest.fn(),
  };
  const cloudBackupService = { provider: 'icloud', restoreWallet: jest.fn(), createBackup: jest.fn() };
  let beforeRemove: ((event: { preventDefault: () => void }) => void) | undefined;
  const navigation = {
    navigate: jest.fn(),
    goBack: jest.fn(),
    popToTop: jest.fn(),
    setOptions: jest.fn(),
    addListener: jest.fn((_type: string, handler: typeof beforeRemove) => {
      beforeRemove = handler;
      return jest.fn();
    }),
  };
  const props = { navigation, route: { key: 'CreatePassword', name: 'CreatePassword' } } as unknown as CreatePasswordProps;

  const renderScreen = async (): Promise<void> => {
    const { Wrapper } = createWrapper({ walletService, cloudBackupService });

    await render(wrapPage(<Wrapper><CreatePasswordScreen {...props} /></Wrapper>));
  };

  const fillAndSubmit = async (): Promise<void> => {
    await renderScreen();
    await typePasswords();
    await fireEvent.press(screen.getByTestId('password-submit'));
  };

  beforeEach(() => {
    jest.clearAllMocks();
    walletService.getBiometryKind.mockResolvedValue(null);
    walletService.isBiometricUnlockEnabled.mockResolvedValue(false);
    walletService.getStatus.mockResolvedValue(SessionStatus.UNLOCKED);
    walletService.enableAllBiometrics.mockResolvedValue({ transactionsEnabled: true });
    beforeRemove = undefined;
    useOnboardingStore.getState().clear();
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    useSessionStore.setState({ status: SessionStatus.EMPTY });
    useToastStore.getState().dismiss();
  });

  it('creates the wallet and opens it', async () => {
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.createWallet).toHaveBeenCalledWith({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, requireBackup: true });
    expect(useOnboardingStore.getState().mnemonic).toBeNull();
    expect(walletService.enableAllBiometrics).not.toHaveBeenCalled();
  });

  it('freezes both password fields while the wallet is being created', async () => {
    const pending = deferred();

    walletService.createWallet.mockReturnValue(pending.promise.then(() => ({ keyringId: 'hd-1' })));
    await renderScreen();
    await typePasswords();
    await pressSubmit();

    for (const testID of ['password-input', 'password-confirm']) {
      expect(screen.getByTestId(testID).props.editable).toBe(false);
      // A late change event from the native field is ignored as well.
      await act(async () => screen.getByTestId(testID).props.onChangeText('other password 123'));
      expect(screen.getByTestId(testID).props.value).toBe(TEST_PASSWORD);
    }

    await act(async () => pending.resolve());
    expect(walletService.createWallet).toHaveBeenCalledWith({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, requireBackup: true });
  });

  it('turns on app access but not transactions when the protect step was skipped', async () => {
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.enableBiometricUnlock).toHaveBeenCalledWith(TEST_PASSWORD, ENABLE_BIOMETRICS_PROMPT);
    expect(walletService.enableAllBiometrics).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it.each([
    ['says nothing when the default is declined', new AppError(AppErrorCode.BIOMETRICS_CANCELED), undefined],
    ['warns when the default cannot be turned on', new Error('Keychain write failed'), 'Biometric unlock could not be enabled'],
  ])('%s', async (_case, error, message) => {
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableBiometricUnlock.mockRejectedValueOnce(error);
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useToastStore.getState().toast?.message).toBe(message);
  });

  it('enables biometric app access and transactions when chosen and the device supports it', async () => {
    useOnboardingStore.setState({ protectTransactions: true });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(screen.queryByRole('switch')).toBeNull();
    expect(walletService.enableAllBiometrics).toHaveBeenCalledWith(TEST_PASSWORD, ENABLE_BIOMETRICS_PROMPT);
    expect(walletService.createWallet.mock.invocationCallOrder[0]).toBeLessThan(walletService.enableAllBiometrics.mock.invocationCallOrder[0]);
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('still opens the wallet when enabling biometrics fails or is cancelled', async () => {
    useOnboardingStore.setState({ protectTransactions: true });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableAllBiometrics.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Cancelled'));
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useOnboardingStore.getState().mnemonic).toBeNull();
    expect(walletService.lock).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast?.message).toBe('Biometric unlock could not be enabled');
  });

  it('keeps App access and says transactions are off when only transactions could not be turned on', async () => {
    useOnboardingStore.setState({ protectTransactions: true });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableAllBiometrics.mockResolvedValue({ transactionsEnabled: false });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.enableAllBiometrics).toHaveBeenCalledTimes(1);
    expect(walletService.lock).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast).toMatchObject({
      tone: 'warning',
      message: 'Face ID is on for unlocking, but not for transactions. You can turn it on in Settings.',
    });
  });

  it('names the device biometrics when only transactions could not be turned on', async () => {
    useOnboardingStore.setState({ protectTransactions: true });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FINGERPRINT);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableAllBiometrics.mockResolvedValue({ transactionsEnabled: false });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useToastStore.getState().toast?.message).toBe('Touch ID is on for unlocking, but not for transactions. You can turn it on in Settings.');
  });

  it('still opens the wallet when the biometry check fails', async () => {
    useOnboardingStore.setState({ protectTransactions: true });
    walletService.getBiometryKind.mockRejectedValue(new Error('Keychain unavailable'));
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.enableAllBiometrics).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast?.message).toBe('Biometric unlock could not be enabled');
  });

  it('creates the accounts picked on the import list', async () => {
    useOnboardingStore.setState({ hdIndexes: [0, 3, 7] });
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.createWallet).toHaveBeenCalledWith({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [0, 3, 7], requireBackup: true });
    expect(useOnboardingStore.getState().hdIndexes).toBeNull();
  });

  it('writes the cloud backup chosen earlier once the wallet exists', async () => {
    useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp' });
    await fillAndSubmit();

    // A confirmed backup is shown before the wallet opens.
    expect(await screen.findByText('Backed up to iCloud')).toBeTruthy();
    expect(useSessionStore.getState().status).not.toBe(SessionStatus.UNLOCKED);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(cloudBackupService.createBackup).toHaveBeenCalledWith({ walletPassword: TEST_PASSWORD, backupPassword: 'violet orbit lantern 42', confirmPassword: 'violet orbit lantern 42' });
    expect(walletService.createWallet.mock.invocationCallOrder[0]).toBeLessThan(cloudBackupService.createBackup.mock.invocationCallOrder[0]);
    expect(useOnboardingStore.getState().backupPassword).toBeNull();
    expect(useToastStore.getState().toast).toBeNull();
  });

  it('keeps a backup reminder and still opens the wallet when the cloud backup is not confirmed', async () => {
    const cases: [string, () => void, { tone: string; message: string }][] = [
      ['throws', () => cloudBackupService.createBackup.mockRejectedValue(new Error('offline')), { tone: 'warning', message: 'iCloud backup did not finish. Back up your recovery phrase from Home.' }],
      ['upload error', () => cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp', uploading: { error: new Error('quota') } }), { tone: 'warning', message: 'iCloud backup did not finish. Back up your recovery phrase from Home.' }],
      ['pending', () => cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp', uploading: {} }), { tone: 'info', message: 'iCloud is still uploading your backup.' }],
    ];

    for (const [, arrange, toast] of cases) {
      const backupReminder = { require: jest.fn(), clear: jest.fn() };

      useSessionStore.setState({ status: SessionStatus.EMPTY });
      useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, backupPassword: 'violet orbit lantern 42' });
      walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
      arrange();
      const { Wrapper } = createWrapper({ walletService, cloudBackupService, backupReminder });
      const view = await render(wrapPage(<Wrapper><CreatePasswordScreen {...props} /></Wrapper>));

      await typePasswords();
      await fireEvent.press(screen.getByTestId('password-submit'));

      await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
      expect(walletService.createWallet).toHaveBeenLastCalledWith(expect.objectContaining({ requireBackup: true }));
      expect(backupReminder.clear).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast).toMatchObject(toast);
      await view.unmount();
    }
  });

  it.each([
    ['fails', () => cloudBackupService.createBackup.mockRejectedValue(new Error('offline')), 'iCloud backup did not finish. Back up your recovery phrase from Home.'],
    ['is still uploading', () => cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp', uploading: {} }), 'iCloud is still uploading your backup.'],
  ])('reports both outcomes when the Transactions prompt is cancelled and the backup %s', async (_case, arrange, backupNotice) => {
    useOnboardingStore.setState({ protectTransactions: true, backupPassword: 'violet orbit lantern 42' });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableAllBiometrics.mockResolvedValue({ transactionsEnabled: false });
    arrange();
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useToastStore.getState().toast).toMatchObject({
      tone: 'warning',
      message: `Face ID is on for unlocking, but not for transactions. You can turn it on in Settings. ${backupNotice}`,
    });
  });

  it('ends both failed biometric unlock and a failed backup with a sentence each', async () => {
    useOnboardingStore.setState({ protectTransactions: true, backupPassword: 'violet orbit lantern 42' });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableAllBiometrics.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_CANCELED));
    cloudBackupService.createBackup.mockRejectedValue(new Error('offline'));
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useToastStore.getState().toast?.message).toBe('Biometric unlock could not be enabled. iCloud backup did not finish. Back up your recovery phrase from Home.');
  });

  it('shows the Transactions warning with the backup confirmation when the backup succeeds', async () => {
    useOnboardingStore.setState({ protectTransactions: true, backupPassword: 'violet orbit lantern 42' });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.enableAllBiometrics.mockResolvedValue({ transactionsEnabled: false });
    cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp' });
    await fillAndSubmit();

    expect(await screen.findByText('Backed up to iCloud')).toBeTruthy();
    expect(useToastStore.getState().toast).toMatchObject({
      tone: 'warning',
      message: 'Face ID is on for unlocking, but not for transactions. You can turn it on in Settings.',
    });
  });

  it('clears the reminder once the cloud upload is confirmed, and sets none when the phrase was already saved', async () => {
    const backupReminder = { require: jest.fn(), clear: jest.fn() };

    useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp' });
    const { Wrapper } = createWrapper({ walletService, cloudBackupService, backupReminder });
    const view = await render(wrapPage(<Wrapper><CreatePasswordScreen {...props} /></Wrapper>));

    await typePasswords();
    await fireEvent.press(screen.getByTestId('password-submit'));
    await screen.findByText('Backed up to iCloud');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.createWallet).toHaveBeenLastCalledWith(expect.objectContaining({ requireBackup: true }));
    expect(backupReminder.clear).toHaveBeenCalledWith('hd-1');
    await view.unmount();

    useSessionStore.setState({ status: SessionStatus.EMPTY });
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, phraseSaved: true });
    await render(wrapPage(<Wrapper><CreatePasswordScreen {...props} /></Wrapper>));
    await typePasswords();
    await fireEvent.press(screen.getByTestId('password-submit'));
    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(walletService.createWallet).toHaveBeenLastCalledWith(expect.objectContaining({ requireBackup: false }));
  });

  it('opens the wallet on its own a moment after a confirmed backup, and only once', async () => {
    jest.useFakeTimers();

    try {
      useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
      walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
      cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp' });
      await fillAndSubmit();
      await act(() => jest.advanceTimersByTimeAsync(0));

      expect(screen.getByText('Backed up to iCloud')).toBeTruthy();
      expect(useSessionStore.getState().status).not.toBe(SessionStatus.UNLOCKED);

      // Leaving the screen (e.g. Android back) is held and opens the wallet instead.
      const preventDefault = jest.fn();

      beforeRemove?.({ preventDefault });
      expect(preventDefault).toHaveBeenCalled();
      await act(() => jest.advanceTimersByTimeAsync(BACKUP_COMPLETE_MS));

      expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED);
      expect(walletService.getStatus).toHaveBeenCalledTimes(1);
    }
    finally {
      jest.useRealTimers();
    }
  });

  // Android can destroy the activity while the JS context keeps running.
  describe('when the screen unmounts before onboarding ends', () => {
    beforeEach(() => {
      walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
      walletService.lock.mockImplementation(() => {
        walletService.getStatus.mockResolvedValue(SessionStatus.LOCKED);
      });
    });

    afterEach(() => walletService.lock.mockReset());

    const expectLocked = async (): Promise<void> => {
      await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED));
      expect(walletService.lock).toHaveBeenCalled();
      expect(useOnboardingStore.getState().mnemonic).toBeNull();
    };

    it('locks the new wallet from the backup confirmation', async () => {
      useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
      cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp' });
      await fillAndSubmit();
      expect(await screen.findByText('Backed up to iCloud')).toBeTruthy();

      await screen.unmount();
      await expectLocked();
    });

    it.each([
      ['confirmed', { kind: 'backedUp' }],
      ['not confirmed', { kind: 'none' }],
    ])('locks the new wallet at once while a backup is pending that ends %s', async (_case, result) => {
      const pending = deferred();

      useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
      cloudBackupService.createBackup.mockReturnValue(pending.promise.then(() => result));
      await renderScreen();
      await typePasswords();
      await pressSubmit();
      await waitFor(() => expect(cloudBackupService.createBackup).toHaveBeenCalled());

      await screen.unmount();
      await expectLocked();
      await act(async () => pending.resolve());
      await expectLocked();
    });

    it('locks a wallet still being created once it is saved, without waiting for the backup or asking for biometrics', async () => {
      const creation = deferred();
      const backup = deferred();

      useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42', protectTransactions: true });
      walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
      walletService.createWallet.mockReturnValue(creation.promise.then(() => ({ keyringId: 'hd-1' })));
      cloudBackupService.createBackup.mockReturnValue(backup.promise.then(() => ({ kind: 'backedUp' })));
      await renderScreen();
      await typePasswords();
      await pressSubmit();
      await screen.unmount();
      // A lock now would undo the creation.
      expect(walletService.lock).not.toHaveBeenCalled();
      await act(async () => creation.resolve());
      await expectLocked();
      await waitFor(() => expect(cloudBackupService.createBackup).toHaveBeenCalledTimes(1));
      expect(walletService.enableAllBiometrics).not.toHaveBeenCalled();

      // Unlocked again meanwhile: the late backup must not touch that session.
      useSessionStore.setState({ status: SessionStatus.UNLOCKED });
      walletService.lock.mockClear();
      await act(async () => backup.resolve());
      await waitFor(() => expect(useToastStore.getState().toast?.message).toBe('Biometric unlock could not be enabled'));
      expect(walletService.lock).not.toHaveBeenCalled();
      expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED);
    });

    it('locks at once while the biometric prompt is up', async () => {
      const prompt = deferred();

      walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
      walletService.enableBiometricUnlock.mockReturnValueOnce(prompt.promise);
      await renderScreen();
      await typePasswords();
      await pressSubmit();
      await waitFor(() => expect(walletService.enableBiometricUnlock).toHaveBeenCalled());
      await screen.unmount();
      await expectLocked();
      await act(async () => prompt.resolve());
      await expectLocked();
    });

    it.each([
      ['without a backup', null],
      ['from the backup confirmation', 'violet orbit lantern 42'],
    ])('locks the new wallet when it unmounts while finishing %s', async (_case, backupPassword) => {
      let resolveStatus: (status: SessionStatus) => void = () => undefined;

      useOnboardingStore.setState({ backupPassword });
      cloudBackupService.createBackup.mockResolvedValue({ kind: 'backedUp' });
      // Read before the lock, so it still answers unlocked afterwards.
      walletService.getStatus.mockImplementation(() => new Promise((resolve) => {
        resolveStatus = resolve;
      }));
      await renderScreen();
      await typePasswords();
      await pressSubmit();

      if (backupPassword) {
        expect(await screen.findByText('Backed up to iCloud')).toBeTruthy();
        // Android back finishes onboarding from the confirmation.
        beforeRemove?.({ preventDefault: jest.fn() });
      }

      await waitFor(() => expect(walletService.getStatus).toHaveBeenCalledTimes(1));
      await screen.unmount();
      expect(walletService.lock).toHaveBeenCalled();
      // The next root is up before the old status read ends.
      await renderScreen();
      await act(async () => resolveStatus(SessionStatus.UNLOCKED));
      await expectLocked();
    });

    it('keeps the wallet open when finishing itself replaces the screen', async () => {
      await fillAndSubmit();
      await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
      await screen.unmount();
      expect(walletService.lock).not.toHaveBeenCalled();
      expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED);
    });

    it('does nothing when no wallet is being created', async () => {
      await renderScreen();
      await screen.unmount();
      expect(walletService.lock).not.toHaveBeenCalled();
      expect(useSessionStore.getState().status).toBe(SessionStatus.EMPTY);
    });
  });

  it('stops waiting for a cloud backup that does not finish in time', async () => {
    jest.useFakeTimers();

    try {
      useOnboardingStore.setState({ backupPassword: 'violet orbit lantern 42' });
      walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
      cloudBackupService.createBackup.mockReturnValue(new Promise(() => undefined));
      await fillAndSubmit();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });

      expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED);
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('skips the cloud backup when none was chosen', async () => {
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(cloudBackupService.createBackup).not.toHaveBeenCalled();
  });

  it('rejects a wallet password equal to the backup password', async () => {
    useOnboardingStore.setState({ backupPassword: TEST_PASSWORD });
    await fillAndSubmit();

    expect(await screen.findByText('Use a different password from your backup password')).toBeTruthy();
    expect(walletService.createWallet).not.toHaveBeenCalled();
  });

  it('labels the step by whether the protect step was offered', async () => {
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    await renderScreen();
    expect(await screen.findByText('SETUP / 2 OF 2')).toBeTruthy();
  });

  it('labels the step without biometrics', async () => {
    await renderScreen();
    expect(await screen.findByText('SETUP / PASSWORD')).toBeTruthy();
  });

  it('stays on the form when nothing was stored', async () => {
    walletService.createWallet.mockRejectedValue(new AppError(AppErrorCode.STORAGE_ERROR, 'Keychain write failed'));
    walletService.getStatus.mockResolvedValue(SessionStatus.EMPTY);
    await fillAndSubmit();

    expect(await screen.findByText('Keychain write failed')).toBeTruthy();
    expect(walletService.lock).not.toHaveBeenCalled();
    expect(useSessionStore.getState().status).toBe(SessionStatus.EMPTY);
    expect(useOnboardingStore.getState().mnemonic).toBe(TEST_MNEMONIC);
  });

  it('locks and leaves onboarding when the vault was written before the failure', async () => {
    walletService.createWallet.mockRejectedValue(new AppError(AppErrorCode.STORAGE_ERROR, 'Account write failed'));
    walletService.getStatus.mockResolvedValue(SessionStatus.UNLOCKED);
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED));
    expect(walletService.lock).toHaveBeenCalledTimes(1);
    expect(useOnboardingStore.getState().mnemonic).toBeNull();
    expect(useToastStore.getState().toast?.message).toBe('Your wallet was saved. Unlock it to continue.');
  });

  it('does not reopen the wallet when it was locked during the biometric prompt', async () => {
    useOnboardingStore.setState({ protectTransactions: true });
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    // e.g. the error boundary locked the keyring while the prompt was open.
    walletService.enableAllBiometrics.mockImplementation(async () => {
      walletService.getStatus.mockResolvedValue(SessionStatus.LOCKED);
      return { transactionsEnabled: true };
    });
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED));
    expect(useOnboardingStore.getState().mnemonic).toBeNull();
    expect(useToastStore.getState().toast?.message).toBe('Your wallet was saved. Unlock it to continue.');
  });

  it('starts onboarding over when the new wallet was removed meanwhile', async () => {
    walletService.createWallet.mockResolvedValue({ keyringId: 'hd-1' });
    walletService.getStatus.mockResolvedValue(SessionStatus.EMPTY);
    await fillAndSubmit();

    await waitFor(() => expect(navigation.popToTop).toHaveBeenCalledTimes(1));
    expect(useSessionStore.getState().status).toBe(SessionStatus.EMPTY);
  });

  it('blocks leaving the screen while the wallet is being created', async () => {
    const pending = deferred();

    walletService.createWallet.mockReturnValue(pending.promise.then(() => ({ keyringId: 'hd-1' })));
    await renderScreen();
    await typePasswords();
    // Pressed without awaiting the submit, which stays pending until it is resolved.
    await act(async () => {
      mockPage.props?.onSubmit();
    });

    const event = { preventDefault: jest.fn() };

    beforeRemove?.(event);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(navigation.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });

    await act(async () => pending.resolve());
    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
  });

  it('allows leaving the screen when not submitting', async () => {
    await renderScreen();
    const event = { preventDefault: jest.fn() };

    beforeRemove?.(event);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('shows a strength label only for passwords the policy accepts', async () => {
    await renderScreen();

    // 7 characters: zxcvbn rates it medium, but the length rule rejects it.
    await fireEvent.changeText(screen.getByTestId('password-input'), 'aaaZq7!');
    expect(screen.queryByTestId('password-strength')).toBeNull();

    await fireEvent.changeText(screen.getByTestId('password-input'), TEST_PASSWORD);
    expect(screen.getByTestId('password-strength')).toBeTruthy();
  });

  it('restores a decrypted cloud backup with the new password instead of creating a wallet', async () => {
    const backup = { version: 1, backupId: 'a'.repeat(32), createdAt: 1, keyrings: [] } as never;

    useOnboardingStore.setState({ mnemonic: null, restoreBackup: backup });
    cloudBackupService.restoreWallet.mockResolvedValue(undefined);
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(screen.queryByText('Creating wallet…')).toBeNull();
    expect(cloudBackupService.restoreWallet).toHaveBeenCalledWith(backup, TEST_PASSWORD, {});
    expect(walletService.createWallet).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().restoreBackup).toBeNull();
  });

  it('restores only the wallets picked from the backup', async () => {
    const backup = { version: 1, backupId: 'a'.repeat(32), createdAt: 1, keyrings: [] } as never;

    useOnboardingStore.setState({ mnemonic: null, restoreBackup: backup, restoreKeyringIds: ['k2'] });
    cloudBackupService.restoreWallet.mockResolvedValue(undefined);
    await fillAndSubmit();

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(cloudBackupService.restoreWallet).toHaveBeenCalledWith(backup, TEST_PASSWORD, { keyringIds: ['k2'] });
    expect(useOnboardingStore.getState().restoreKeyringIds).toBeNull();
  });

  it('never swaps the phrase it was opened with for a backup set later', async () => {
    const backup = { version: 1, backupId: 'a'.repeat(32), createdAt: 1, keyrings: [] } as never;

    await renderScreen();
    await act(() => useOnboardingStore.getState().setRestoreBackup(backup));
    await typePasswords();
    await fireEvent.press(screen.getByTestId('password-submit'));

    expect(cloudBackupService.restoreWallet).not.toHaveBeenCalled();
    expect(walletService.createWallet).not.toHaveBeenCalled();
    expect(props.navigation.popToTop).toHaveBeenCalled();
    expect(useOnboardingStore.getState()).toMatchObject({ mnemonic: null, restoreBackup: null });
  });

  it('goes back to the start without a phrase or backup', async () => {
    useOnboardingStore.setState({ mnemonic: null, restoreBackup: null });
    await fillAndSubmit();

    expect(props.navigation.popToTop).toHaveBeenCalled();
    expect(walletService.createWallet).not.toHaveBeenCalled();
  });
});
