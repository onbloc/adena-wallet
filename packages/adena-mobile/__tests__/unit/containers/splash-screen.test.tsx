import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';

import { SplashScreen } from '../../../src/containers/splash-screen';
import { AppError, AppErrorCode, BIOMETRICS_INVALIDATED_MESSAGE } from '../../../src/core/errors';
import { queryKeys } from '../../../src/queries/query-keys';
import { BiometryKind } from '../../../src/security/secure-store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { createTestQueryClient, createWrapper } from '../../helpers/query-wrapper';
import { wrapPage } from '../components/pages/render-page';

type SplashProps = Parameters<typeof SplashScreen>[0];

describe('SplashScreen', () => {
  const walletService = {
    unlockWithBiometrics: jest.fn(),
    getBiometryKind: jest.fn(),
    isBiometricUnlockEnabled: jest.fn(),
  };
  const navigation = { replace: jest.fn() };
  const props = { navigation, route: { key: 'Splash', name: 'Splash' } } as unknown as SplashProps;

  const setup = (client = createTestQueryClient()) => {
    const { Wrapper } = createWrapper({ walletService }, client);
    const tree = () => wrapPage(<Wrapper><SplashScreen {...props} /></Wrapper>);

    return { view: render(tree()), tree };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    walletService.getBiometryKind.mockResolvedValue(BiometryKind.FACE);
    walletService.isBiometricUnlockEnabled.mockResolvedValue(true);
    walletService.unlockWithBiometrics.mockResolvedValue(undefined);
    useSessionStore.setState({ status: SessionStatus.LOCKED, revision: 0, unlockedBefore: false });
  });

  it('shows the labelled logo while it asks for biometrics', async () => {
    walletService.unlockWithBiometrics.mockReturnValue(new Promise(() => undefined));
    await setup().view;

    expect(screen.getByLabelText('Adena, unlocking')).toBeTruthy();
    expect(screen.getByTestId('splash')).toBeTruthy();
    await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledWith({ title: 'Unlock Adena', cancel: 'Use password' }));
  });

  it('shows a plain canvas instead of the logo when the wallet locks again mid-use', async () => {
    useSessionStore.getState().setStatus(SessionStatus.UNLOCKED);
    useSessionStore.getState().setStatus(SessionStatus.LOCKED);
    walletService.unlockWithBiometrics.mockReturnValue(new Promise(() => undefined));
    await setup().view;

    expect(screen.getByTestId('relock')).toBeTruthy();
    expect(screen.queryByTestId('splash')).toBeNull();
    await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1));
  });

  it('unlocks straight into the wallet when biometrics succeed', async () => {
    await setup().view;

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useSessionStore.getState().revision).toBe(1);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('falls back to the password without a message on cancel', async () => {
    walletService.unlockWithBiometrics.mockRejectedValue(new AppError(AppErrorCode.BIOMETRICS_CANCELED));
    await setup().view;

    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('Unlock', { error: undefined }));
    expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
  });

  it.each([
    ['lockout or an invalidated key', AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Face ID is unavailable. Enter your password.'],
    ['an out-of-date stored password', AppErrorCode.INVALID_PASSWORD, 'Biometric password is out of date. Enter your password.'],
  ])('passes the reason for %s to the unlock screen', async (_case, code, message) => {
    walletService.unlockWithBiometrics.mockRejectedValue(new AppError(code));
    await setup().view;

    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('Unlock', { error: message }));
  });

  it('goes straight to the password when biometrics are off', async () => {
    walletService.isBiometricUnlockEnabled.mockResolvedValue(false);
    await setup().view;

    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('Unlock'));
    expect(walletService.unlockWithBiometrics).not.toHaveBeenCalled();
  });

  it('goes straight to the password when the device has no usable biometrics', async () => {
    walletService.getBiometryKind.mockResolvedValue(null);
    await setup().view;

    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('Unlock'));
    expect(walletService.unlockWithBiometrics).not.toHaveBeenCalled();
  });

  it('asks only once even when it re-renders', async () => {
    walletService.unlockWithBiometrics.mockReturnValue(new Promise(() => undefined));
    const { view, tree } = setup();
    const rendered = await view;

    await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1));
    await rendered.rerender(tree());
    await rendered.rerender(tree());
    expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1);
  });

  it('refreshes the biometric status before falling back when biometrics changed', async () => {
    walletService.unlockWithBiometrics.mockImplementation(async () => {
      walletService.isBiometricUnlockEnabled.mockResolvedValue(false);
      throw new AppError(AppErrorCode.BIOMETRICS_INVALIDATED, BIOMETRICS_INVALIDATED_MESSAGE);
    });
    await setup().view;

    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('Unlock', { error: BIOMETRICS_INVALIDATED_MESSAGE }));
    expect(walletService.isBiometricUnlockEnabled).toHaveBeenCalledTimes(2);
  });

  describe('while the app is not in the foreground', () => {
    const initialState = AppState.currentState;
    let listeners: ((state: AppStateStatus) => void)[] = [];

    const changeAppState = (state: AppStateStatus) => act(async () => {
      AppState.currentState = state;
      listeners.forEach(listener => listener(state));
    });

    // Long enough for the status query to resolve and re-render.
    const settle = () => act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    beforeEach(() => {
      listeners = [];
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
        const listener = handler as (state: AppStateStatus) => void;

        listeners.push(listener);
        return {
          remove: () => {
            listeners = listeners.filter(item => item !== listener);
          },
        } as never;
      });
    });

    afterEach(() => {
      AppState.currentState = initialState;
      jest.restoreAllMocks();
    });

    it.each<AppStateStatus>(['inactive', 'background'])('waits for a launch that is still %s, then asks once', async (state) => {
      AppState.currentState = state;
      await setup().view;
      await settle();

      expect(walletService.getBiometryKind).not.toHaveBeenCalled();
      expect(walletService.unlockWithBiometrics).not.toHaveBeenCalled();
      expect(navigation.replace).not.toHaveBeenCalled();

      await changeAppState('active');
      await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
      expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['no usable biometrics', { kind: null, enabled: true }],
      ['App access off', { kind: BiometryKind.FACE, enabled: false }],
    ])('ignores a cached status with %s and decides on a check made once active', async (_case, cached) => {
      const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, gcTime: Infinity } } });

      client.setQueryData(queryKeys.biometric(), cached);
      AppState.currentState = 'inactive';
      await setup(client).view;
      await settle();
      expect(navigation.replace).not.toHaveBeenCalled();

      await changeAppState('active');
      await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1));
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('holds the prompt when the app becomes inactive while the status is read', async () => {
      let resolveKind: (kind: BiometryKind) => void = () => undefined;

      AppState.currentState = 'active';
      walletService.getBiometryKind.mockReturnValue(new Promise((resolve) => {
        resolveKind = resolve;
      }));
      await setup().view;
      await changeAppState('inactive');
      await act(async () => resolveKind(BiometryKind.FACE));
      await settle();
      expect(walletService.unlockWithBiometrics).not.toHaveBeenCalled();

      await changeAppState('active');
      await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1));
    });

    it('does not wait on Android', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      AppState.currentState = 'background';
      await setup().view;

      await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1));
    });

    // Rejects the first attempt after the given app states; later attempts succeed.
    const failFirstAttempt = async (states: AppStateStatus[], code: AppErrorCode) => {
      let reject: (error: unknown) => void = () => undefined;

      AppState.currentState = 'active';
      walletService.unlockWithBiometrics.mockImplementationOnce(() => new Promise((_resolve, onReject) => {
        reject = onReject;
      }));
      await setup().view;
      await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1));

      for (const state of states) {
        await changeAppState(state);
      }

      await act(async () => reject(new AppError(code)));
    };

    it.each([AppErrorCode.BIOMETRICS_CANCELED, AppErrorCode.STORAGE_ERROR])('asks again on return when the background cut the prompt off (%s)', async (code) => {
      await failFirstAttempt(['inactive', 'background'], code);
      expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1);
      expect(navigation.replace).not.toHaveBeenCalled();

      await changeAppState('active');
      await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
      expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(2);
    });

    it('asks again when the interrupted prompt only fails after the return', async () => {
      await failFirstAttempt(['inactive', 'background', 'active'], AppErrorCode.BIOMETRICS_CANCELED);

      await waitFor(() => expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(2));
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('asks again when the prompt fails before the background is reported', async () => {
      await failFirstAttempt(['inactive'], AppErrorCode.BIOMETRICS_CANCELED);
      expect(navigation.replace).not.toHaveBeenCalled();

      await changeAppState('background');
      await changeAppState('active');
      await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
      expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(2);
      expect(navigation.replace).not.toHaveBeenCalled();
    });

    it('does not ask again after a cancel, although the Face ID sheet made the app inactive', async () => {
      await failFirstAttempt(['inactive'], AppErrorCode.BIOMETRICS_CANCELED);
      await changeAppState('active');

      expect(navigation.replace).toHaveBeenCalledWith('Unlock', { error: undefined });
      expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1);
    });

    it('does not ask again on Android, whose biometric dialog can report the background', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await failFirstAttempt(['background', 'active'], AppErrorCode.BIOMETRICS_CANCELED);

      expect(navigation.replace).toHaveBeenCalledWith('Unlock', { error: undefined });
      expect(walletService.unlockWithBiometrics).toHaveBeenCalledTimes(1);
    });
  });
});
