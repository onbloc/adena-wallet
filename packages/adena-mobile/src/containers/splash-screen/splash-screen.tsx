import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { AppState, Platform, View } from 'react-native';

import { SplashPage } from '../../components/pages';
import { AppErrorCode, isAppError } from '../../core/errors';
import { useContainer } from '../../di/container-provider';
import { useAppForeground } from '../../hooks/use-app-foreground';
import { describeBiometricFailure } from '../../hooks/use-biometric-password';
import { LockedStackParamList } from '../../navigation/types';
import { queryKeys } from '../../queries/query-keys';
import { useBiometricStatusQuery } from '../../queries/wallet.queries';
import { SessionStatus, useSessionStore } from '../../stores/session.store';
import { useThemeColors } from '../../theme';
import { getBiometryLabel } from '../../utils/biometry';

// iOS cancels or refuses the prompt when the app leaves the foreground; both are worth asking again.
const isInterruption = (error: unknown): boolean =>
  isAppError(error, AppErrorCode.BIOMETRICS_CANCELED) || isAppError(error, AppErrorCode.STORAGE_ERROR);

// Resolves once the app is active again or in the background.
const leaveInactive = (): Promise<void> => new Promise((resolve) => {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'inactive') {
      subscription.remove();
      resolve();
    }
  });
});

// First screen of every lock episode: one biometric attempt in the foreground, then the password screen on any failure.
// An attempt cut off by the app going to the background does not count.
export const SplashScreen = ({ navigation }: NativeStackScreenProps<LockedStackParamList, 'Splash'>): ReactElement => {
  const { walletService } = useContainer();
  const queryClient = useQueryClient();
  // iOS only: a cold start can get here before the app is active, where the prompt can fail without being shown.
  // The status waits too, so the decision never rests on a check made that early or on a cached one.
  const appForeground = useAppForeground();
  const foreground = appForeground || Platform.OS !== 'ios';
  const biometric = useBiometricStatusQuery({ enabled: foreground, fresh: true });
  const statusReady = biometric.isFetchedAfterMount;
  const attemptedRef = useRef(false);
  const backgroundedRef = useRef(false);
  const [interruptions, setInterruptions] = useState(0);
  const relock = useSessionStore(state => state.unlockedBefore);
  const canvas = useThemeColors().background.canvas;
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;

    return (): void => {
      mountedRef.current = false;
    };
  }, []);

  // Only 'background' counts: the Face ID sheet itself makes the app inactive.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        backgroundedRef.current = true;
      }
    });

    return (): void => subscription.remove();
  }, []);

  useEffect(() => {
    if (!foreground || !statusReady || attemptedRef.current) {
      return;
    }

    // No usable biometrics (none enrolled, or Face ID denied for Adena): the prompt could only fail.
    if (!biometric.data?.enabled || !biometric.data.kind) {
      attemptedRef.current = true;
      navigation.replace('Unlock');
      return;
    }

    attemptedRef.current = true;
    backgroundedRef.current = false;

    const label = getBiometryLabel(biometric.data.kind);

    walletService.unlockWithBiometrics({ title: 'Unlock Adena', cancel: 'Use password' }).then(
      () => {
        const session = useSessionStore.getState();

        session.bumpRevision();
        session.setStatus(SessionStatus.UNLOCKED);
      },
      async (error: unknown) => {
        // The setting was turned off; refresh so the unlock screen does not prompt again.
        if (isAppError(error, AppErrorCode.BIOMETRICS_INVALIDATED)) {
          await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
        }

        // A canceled prompt can be reported before iOS says whether the app went to the background.
        if (Platform.OS === 'ios' && AppState.currentState === 'inactive' && !backgroundedRef.current && isInterruption(error)) {
          await leaveInactive();
        }

        if (!mountedRef.current) {
          return;
        }

        // Android can report 'background' for its own biometric dialog, so a plain cancel could ask forever there.
        if (Platform.OS === 'ios' && backgroundedRef.current && isInterruption(error)) {
          attemptedRef.current = false;
          setInterruptions(count => count + 1);
        }
        else {
          navigation.replace('Unlock', { error: describeBiometricFailure(error, label) });
        }
      },
    );
  }, [biometric.data, foreground, interruptions, navigation, queryClient, statusReady, walletService]);

  // A re-lock mid-use shows a plain canvas, so the launch logo does not flash before the password screen.
  return relock
    ? <View style={{ flex: 1, backgroundColor: canvas }} accessible accessibilityLabel='Adena, unlocking' testID='relock' />
    : <SplashPage accessibilityLabel='Adena, unlocking' />;
};
