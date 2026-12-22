import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ChangePasswordScreen } from '../../../../src/containers/main/change-password-screen';
import { AppError, AppErrorCode, PasswordChangeUnconfirmedError, PasswordNotChangedError } from '../../../../src/core/errors';
import { BiometryKind } from '../../../../src/security/secure-store';
import { PASSWORD_CHANGE_UNCONFIRMED_MESSAGE } from '../../../../src/services/wallet.service';
import { SessionStatus, useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { focusedTestIds, focusMock } from '../../../helpers/focus';
import { createWrapper } from '../../../helpers/query-wrapper';
import { TEST_PASSWORD } from '../../../helpers/test-container';
import { wrapPage } from '../../components/pages/render-page';

type ChangePasswordProps = Parameters<typeof ChangePasswordScreen>[0];

const NEXT_PASSWORD = 'another sturdy passphrase 42';

describe('ChangePasswordScreen', () => {
  const walletService = {
    changePassword: jest.fn(),
    enableBiometricUnlock: jest.fn(),
    disableBiometricUnlock: jest.fn(),
    getBiometryKind: jest.fn(),
    isBiometricUnlockEnabled: jest.fn(),
    readBiometricPassword: jest.fn(),
    verifyPassword: jest.fn(),
  };
  const listeners: Record<string, (event?: unknown) => void> = {};
  const blurListener = (): void => listeners.blur();
  const navigation = {
    goBack: jest.fn(),
    isFocused: () => true,
    addListener: jest.fn((event: string, handler: (event?: unknown) => void) => {
      listeners[event] = handler;
      return jest.fn();
    }),
  };
  const props = { navigation, route: { key: 'ChangePassword', name: 'ChangePassword' } } as unknown as ChangePasswordProps;

  const setup = async (): Promise<void> => {
    const { Wrapper } = createWrapper({ walletService });

    await render(wrapPage(<Wrapper><ChangePasswordScreen {...props} /></Wrapper>));
  };

  const fill = async (current = TEST_PASSWORD, next = NEXT_PASSWORD, confirm = next): Promise<void> => {
    await fireEvent.changeText(screen.getByTestId('current-password-input'), current);
    await fireEvent.changeText(screen.getByTestId('new-password-input'), next);
    await fireEvent.changeText(screen.getByTestId('new-password-confirm'), confirm);
  };

  const submit = (): Promise<void> => fireEvent.press(screen.getByTestId('change-password-submit'));

  beforeEach(() => {
    jest.clearAllMocks();
    walletService.changePassword.mockResolvedValue({ biometricUnlockRemoved: true });
    walletService.verifyPassword.mockResolvedValue(undefined);
    walletService.enableBiometricUnlock.mockResolvedValue(undefined);
    walletService.disableBiometricUnlock.mockResolvedValue(undefined);
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.isBiometricUnlockEnabled.mockResolvedValue(true);
    // A canceled prompt by default, so the typed current password is used.
    walletService.readBiometricPassword.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'canceled'));
    focusMock().mockClear();
    useToastStore.getState().dismiss();
    useSessionStore.getState().setStatus(SessionStatus.UNLOCKED);
  });

  it('changes the password, re-escrows it for biometrics and goes back', async () => {
    await setup();
    await waitFor(() => expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalled());
    // Biometric unlock moved to the Face ID settings.
    expect(screen.queryByRole('switch')).toBeNull();
    await fill();
    await submit();

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
    expect(walletService.changePassword).toHaveBeenCalledWith(TEST_PASSWORD, NEXT_PASSWORD);
    expect(walletService.enableBiometricUnlock).toHaveBeenCalledWith(NEXT_PASSWORD);
    expect(walletService.changePassword.mock.invocationCallOrder[0]).toBeLessThan(walletService.enableBiometricUnlock.mock.invocationCallOrder[0]);
    expect(walletService.disableBiometricUnlock).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast?.message).toBe('Password changed');
  });

  it('leaves biometrics alone when they are off', async () => {
    walletService.isBiometricUnlockEnabled.mockResolvedValue(false);
    walletService.changePassword.mockResolvedValue({ biometricUnlockRemoved: false });
    await setup();
    await waitFor(() => expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalled());
    await fill();
    await submit();

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
    expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
    expect(walletService.disableBiometricUnlock).not.toHaveBeenCalled();
  });

  it('keeps the new password and warns when enabling biometrics fails', async () => {
    walletService.enableBiometricUnlock.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'Cancelled'));
    await setup();
    await waitFor(() => expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalled());
    await fill();
    await submit();

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
    expect(walletService.changePassword).toHaveBeenCalledTimes(1);
    // The credential escrowed with the old password is dropped.
    expect(walletService.disableBiometricUnlock).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toast?.tone).toBe('warning');
    expect(useToastStore.getState().toast?.message).toMatch(/^Password changed, but .+ unlock was turned off$/);
  });

  it('shows an incorrect current password', async () => {
    walletService.changePassword.mockRejectedValue(new AppError(AppErrorCode.INVALID_PASSWORD, 'Incorrect password'));
    await setup();
    await fill('wrong password');
    await submit();

    expect(await screen.findByText('Incorrect password.')).toBeTruthy();
    expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  describe('when the change fails', () => {
    const notSaved = (): void => {
      walletService.changePassword.mockRejectedValue(new PasswordNotChangedError(new AppError(AppErrorCode.STORAGE_ERROR, 'Secure storage access failed'), true));
    };
    const ready = async (): Promise<void> => {
      await setup();
      await waitFor(() => expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalled());
    };

    it('re-arms biometric unlock with the current password when nothing was saved', async () => {
      notSaved();
      await ready();
      await fill();
      await submit();

      expect(await screen.findByText('Secure storage access failed')).toBeTruthy();
      await waitFor(() => expect(walletService.enableBiometricUnlock).toHaveBeenCalledWith(TEST_PASSWORD));
      expect(walletService.enableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(walletService.disableBiometricUnlock).not.toHaveBeenCalled();
      expect(navigation.goBack).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast).toBeNull();
      await waitFor(() => expect(screen.getByTestId('change-password-submit')).toBeEnabled());
    });

    it('turns biometric unlock off and says so when re-arming it fails', async () => {
      notSaved();
      walletService.enableBiometricUnlock.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_CANCELED, 'Cancelled'));
      await ready();
      await fill();
      await submit();

      await waitFor(() => expect(walletService.disableBiometricUnlock).toHaveBeenCalledTimes(1));
      expect(walletService.enableBiometricUnlock).toHaveBeenCalledWith(TEST_PASSWORD);
      expect(useToastStore.getState().toast).toMatchObject({ tone: 'warning', message: 'Face ID turned off for app access' });
      expect(navigation.goBack).not.toHaveBeenCalled();
    });

    it.each([
      ['an incorrect current password', new AppError(AppErrorCode.INVALID_PASSWORD, 'Incorrect password'), 'Incorrect password.'],
      ['a lockout', new AppError(AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED, 'Too many attempts. Try again in 30 seconds.'), 'Too many attempts. Try again in 30 seconds.'],
      ['a lock', new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet was locked'), 'Wallet was locked'],
      ['a storage error before saving', new AppError(AppErrorCode.STORAGE_ERROR, 'Secure storage access failed'), 'Secure storage access failed'],
    ])('does not touch biometrics after %s, even with a stale status', async (_name, error, message) => {
      walletService.changePassword.mockRejectedValue(error);
      await ready();
      // The credential went missing earlier; the cached status still says on.
      walletService.isBiometricUnlockEnabled.mockResolvedValue(false);
      await fill();
      await submit();

      expect(await screen.findByText(message)).toBeTruthy();
      await waitFor(() => expect(screen.getByTestId('change-password-submit')).toBeEnabled());
      expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
      expect(walletService.disableBiometricUnlock).not.toHaveBeenCalled();
    });

    it('explains an unconfirmed change and does not re-arm with either password', async () => {
      walletService.changePassword.mockRejectedValue(new PasswordChangeUnconfirmedError(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE, true));
      await ready();
      await fill();
      await submit();

      expect(await screen.findByText(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE)).toBeTruthy();
      await waitFor(() => expect(screen.getByTestId('change-password-submit')).toBeEnabled());
      expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast).toMatchObject({ tone: 'warning', message: 'Face ID turned off for app access' });
      expect(navigation.goBack).not.toHaveBeenCalled();
    });

    it('follows the service, not a pending biometric status, when re-arming', async () => {
      let loaded!: (enabled: boolean) => void;

      // The status is still loading at submit and settles once the service has answered.
      walletService.isBiometricUnlockEnabled.mockReturnValueOnce(new Promise((done) => {
        loaded = done;
      }));
      walletService.changePassword.mockImplementationOnce(async () => {
        setTimeout(() => loaded(true), 0);
        throw new PasswordNotChangedError(new AppError(AppErrorCode.STORAGE_ERROR, 'Secure storage access failed'), true);
      });
      await setup();
      await fill();
      await submit();

      await waitFor(() => expect(walletService.enableBiometricUnlock).toHaveBeenCalledWith(TEST_PASSWORD));
      await waitFor(() => expect(screen.getByTestId('change-password-submit')).toBeEnabled());

      walletService.changePassword.mockResolvedValue({ biometricUnlockRemoved: true });
      await fill();
      await submit();

      await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
      expect(walletService.enableBiometricUnlock).toHaveBeenLastCalledWith(NEXT_PASSWORD);
    });

    it('does not re-arm or warn when the service removed no enabled credential, even with a stale status', async () => {
      walletService.changePassword.mockRejectedValue(new PasswordChangeUnconfirmedError(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE, false));
      await ready();
      await fill();
      await submit();

      expect(await screen.findByText(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE)).toBeTruthy();
      expect(useToastStore.getState().toast).toBeNull();

      walletService.changePassword.mockRejectedValue(new PasswordNotChangedError(new Error('keychain write failed'), false));
      await fill();
      await submit();

      expect(await screen.findByText('keychain write failed')).toBeTruthy();
      expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
      expect(walletService.disableBiometricUnlock).not.toHaveBeenCalled();
    });

    it.each([
      ['an unconfirmed change', new PasswordChangeUnconfirmedError(PASSWORD_CHANGE_UNCONFIRMED_MESSAGE, true), PASSWORD_CHANGE_UNCONFIRMED_MESSAGE],
      ['a change that saved nothing', new PasswordNotChangedError(new Error('keychain write failed'), true), 'keychain write failed'],
    ])('shows the outcome of %s after biometrics verified the current password', async (_name, error, message) => {
      walletService.readBiometricPassword.mockResolvedValue(TEST_PASSWORD);
      walletService.changePassword.mockRejectedValue(error);
      await setup();
      expect(await screen.findByText('Current password verified with Face ID')).toBeTruthy();

      await fireEvent.changeText(screen.getByTestId('new-password-input'), NEXT_PASSWORD);
      await fireEvent.changeText(screen.getByTestId('new-password-confirm'), NEXT_PASSWORD);
      await submit();

      expect(await screen.findByText(message)).toBeTruthy();
      expect(screen.queryByText('Current password verified with Face ID')).toBeNull();
      expect(screen.getByTestId('current-password-input')).toBeTruthy();
      expect(navigation.goBack).not.toHaveBeenCalled();
    });

    it('does not prompt for biometrics once the wallet locked during the change', async () => {
      let fail!: () => void;

      walletService.changePassword.mockImplementationOnce(() => new Promise((_resolve, reject) => {
        fail = () => reject(new PasswordNotChangedError(new Error('keychain write failed'), true));
      }));
      await ready();
      await fill();
      await act(async () => {
        fireEvent.press(screen.getByTestId('change-password-submit'));
      });
      useSessionStore.getState().setStatus(SessionStatus.LOCKED);
      await act(async () => fail());

      await waitFor(() => expect(screen.getByTestId('change-password-submit')).toBeEnabled());
      expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
      expect(walletService.disableBiometricUnlock).toHaveBeenCalledTimes(1);
    });

    it('turns biometric unlock off when a lock lands during the re-arm', async () => {
      notSaved();
      walletService.enableBiometricUnlock.mockImplementation(async () => {
        useSessionStore.getState().setStatus(SessionStatus.LOCKED);
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'Wallet was locked');
      });
      await ready();
      await fill();
      await submit();

      await waitFor(() => expect(walletService.disableBiometricUnlock).toHaveBeenCalledTimes(1));
      expect(walletService.enableBiometricUnlock).toHaveBeenCalledTimes(1);
    });
  });

  it('does not prompt for biometrics after a change that finished once the wallet locked', async () => {
    let finish!: () => void;

    walletService.changePassword.mockImplementationOnce(() => new Promise((done) => {
      finish = () => done({ biometricUnlockRemoved: true });
    }));
    await setup();
    await waitFor(() => expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalled());
    await fill();
    await act(async () => {
      fireEvent.press(screen.getByTestId('change-password-submit'));
    });
    useSessionStore.getState().setStatus(SessionStatus.LOCKED);
    await act(async () => finish());

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
    expect(walletService.enableBiometricUnlock).not.toHaveBeenCalled();
    expect(useToastStore.getState().toast?.message).toMatch(/^Password changed, but .+ unlock was turned off$/);
  });

  it('shows the lockout message after too many attempts', async () => {
    walletService.changePassword.mockRejectedValue(new AppError(AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED, 'Too many attempts. Try again in 30 seconds.'));
    await setup();
    await fill();
    await submit();

    expect(await screen.findByText('Too many attempts. Try again in 30 seconds.')).toBeTruthy();
  });

  it('rejects a mismatched confirmation without calling the service', async () => {
    await setup();
    await fill(TEST_PASSWORD, NEXT_PASSWORD, 'something else entirely');
    await submit();

    expect(screen.getByText('Passwords do not match')).toBeTruthy();
    expect(walletService.changePassword).not.toHaveBeenCalled();
  });

  it.each([
    ['a weak password', '123456789012', 'Password is too simple.'],
    ['the current password', TEST_PASSWORD, 'You can’t use your current password'],
  ])('rejects %s without calling the service', async (_name, next, message) => {
    await setup();
    await fill(TEST_PASSWORD, next);
    await submit();

    expect(screen.getByText(message)).toBeTruthy();
    expect(walletService.changePassword).not.toHaveBeenCalled();
  });

  it('submits only once when pressed again while the change is in flight', async () => {
    await setup();
    await fill();
    const button = screen.getByTestId('change-password-submit');

    // The second press lands before the first submit settles or re-renders.
    walletService.changePassword.mockImplementationOnce(async () => {
      await fireEvent.press(button);
      return { biometricUnlockRemoved: true };
    });
    await fireEvent.press(button);

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
    expect(walletService.changePassword).toHaveBeenCalledTimes(1);
  });

  it('clears the password fields on blur', async () => {
    await setup();
    await fill();
    await act(async () => blurListener());

    await waitFor(() => expect(screen.getByTestId('current-password-input').props.value).toBe(''));
    expect(screen.getByTestId('new-password-input').props.value).toBe('');
    expect(screen.getByTestId('new-password-confirm').props.value).toBe('');
  });

  it('blocks leaving while the change is in flight', async () => {
    let finish!: () => void;

    walletService.changePassword.mockImplementationOnce(() => new Promise((done) => {
      finish = () => done({ biometricUnlockRemoved: true });
    }));
    await setup();
    await waitFor(() => expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalled());
    await fill();
    await act(async () => {
      fireEvent.press(screen.getByTestId('change-password-submit'));
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    const removal = { preventDefault: jest.fn() };

    listeners.beforeRemove(removal);
    expect(navigation.goBack).not.toHaveBeenCalled();
    expect(removal.preventDefault).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
    const afterwards = { preventDefault: jest.fn() };

    listeners.beforeRemove(afterwards);
    expect(afterwards.preventDefault).not.toHaveBeenCalled();
  });

  describe('biometrics first for the current password', () => {
    it('prompts once on open and changes the password with the released current password', async () => {
      walletService.readBiometricPassword.mockResolvedValue(TEST_PASSWORD);
      await setup();

      expect(await screen.findByText('Current password verified with Face ID')).toBeTruthy();
      expect(walletService.readBiometricPassword).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('current-password-input')).toBeNull();
      expect(focusedTestIds()).toEqual(['new-password-input']);

      await fireEvent.changeText(screen.getByTestId('new-password-input'), NEXT_PASSWORD);
      await fireEvent.changeText(screen.getByTestId('new-password-confirm'), NEXT_PASSWORD);
      await fireEvent(screen.getByTestId('new-password-confirm'), 'submitEditing');

      await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
      expect(walletService.changePassword).toHaveBeenCalledWith(TEST_PASSWORD, NEXT_PASSWORD);
    });

    it('falls back to the focused current password field after a cancel, and retries from the button', async () => {
      await setup();

      await waitFor(() => expect(focusedTestIds()).toEqual(['current-password-input']));
      expect(walletService.readBiometricPassword).toHaveBeenCalledTimes(1);
      walletService.readBiometricPassword.mockResolvedValueOnce(TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Use Face ID' }));

      expect(walletService.readBiometricPassword).toHaveBeenCalledTimes(2);
      expect(await screen.findByText('Current password verified with Face ID')).toBeTruthy();
    });

    it('explains a lockout and keeps the typed path', async () => {
      walletService.readBiometricPassword.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'lockout'));
      await setup();

      expect(await screen.findByText('Face ID is unavailable. Enter your password.')).toBeTruthy();
      await fill();
      await submit();
      await waitFor(() => expect(walletService.changePassword).toHaveBeenCalledWith(TEST_PASSWORD, NEXT_PASSWORD));
    });

    it('focuses the current password without prompting when biometric unlock is off', async () => {
      walletService.isBiometricUnlockEnabled.mockResolvedValue(false);
      await setup();

      await waitFor(() => expect(focusedTestIds()).toEqual(['current-password-input']));
      expect(walletService.readBiometricPassword).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Use Face ID' })).toBeNull();
    });
  });
});
