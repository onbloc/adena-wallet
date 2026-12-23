import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { TextInputInstance } from 'react-native';

import { ChangePasswordPage, PasswordStrengthView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { AppErrorCode, isAppError, PasswordChangeUnconfirmedError, PasswordNotChangedError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { useBiometricPassword } from '../../../hooks/use-biometric-password';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { queryKeys } from '../../../queries/query-keys';
import { useBiometricStatusQuery } from '../../../queries/wallet.queries';
import { evaluatePassword, findPasswordIssue, PASSWORD_ISSUE_MESSAGE, PasswordIssue, PasswordStrength } from '../../../security/password-policy';
import { SessionStatus, useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { getBiometryLabel } from '../../../utils/biometry';

export const ChangePasswordScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ChangePassword'>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key, { relative: true });
  const { walletService } = useContainer();
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [currentError, setCurrentError] = useState<string>();
  const [newError, setNewError] = useState<string>();
  const [confirmError, setConfirmError] = useState<string>();
  const biometric = useBiometricStatusQuery();
  const biometricLabel = getBiometryLabel(biometric.data?.kind ?? null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const biometricPassword = useBiometricPassword();
  const { option: biometricOption, read: readBiometricPassword } = biometricPassword;
  // The current password released by biometrics; never rendered, cleared with the other passwords.
  const verifiedPasswordRef = useRef<string | null>(null);
  const [verifiedWith, setVerifiedWith] = useState<string>();
  const autoPromptedRef = useRef(false);
  const currentInputRef = useRef<TextInputInstance>(null);
  const newInputRef = useRef<TextInputInstance>(null);

  // Passwords do not outlive the screen's focus.
  useEffect(() => {
    const clearPasswords = (): void => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      verifiedPasswordRef.current = null;
      setVerifiedWith(undefined);
    };
    const unsubscribeBlur = navigation.addListener('blur', clearPasswords);
    // Leaving mid-change would let the completion's goBack pop the screen below.
    const unsubscribeBeforeRemove = navigation.addListener('beforeRemove', (event) => {
      if (submittingRef.current) {
        event.preventDefault();
      }
    });

    return (): void => {
      unsubscribeBlur();
      unsubscribeBeforeRemove();
      clearPasswords();
    };
  }, [navigation]);

  const verifyCurrentWithBiometrics = useCallback(async (): Promise<void> => {
    if (!biometricOption || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setCurrentError(undefined);
    const result = await readBiometricPassword({ title: 'Change password', cancel: 'Use password' });

    submittingRef.current = false;
    setSubmitting(false);

    if (result.ok) {
      verifiedPasswordRef.current = result.password;
      setCurrentPassword('');
      setVerifiedWith(biometricOption.label);
      newInputRef.current?.focus();
      return;
    }

    setCurrentError(result.message);
    currentInputRef.current?.focus();
  }, [biometricOption, readBiometricPassword]);

  // Biometrics first for the current password, once; the focused field is the fallback.
  useEffect(() => {
    if (!biometricPassword.ready || autoPromptedRef.current) {
      return;
    }

    autoPromptedRef.current = true;

    if (biometricOption) {
      void verifyCurrentWithBiometrics();
    }
    else {
      currentInputRef.current?.focus();
    }
  }, [biometricOption, biometricPassword.ready, verifyCurrentWithBiometrics]);

  const evaluation = newPassword ? evaluatePassword(newPassword) : null;
  const strength: PasswordStrengthView | undefined = evaluation?.valid
    ? evaluation.strength === PasswordStrength.STRONG
      ? { label: 'Strong', color: 'success' }
      : { label: 'Medium', color: 'warning' }
    : undefined;

  // The password change cleared the escrowed one; biometric unlock (set in Face ID settings) is re-armed with the password
  // the vault now takes when the service removed an enabled credential. Resolves false when it stays off, after turning
  // the setting off where that is safe.
  const rearmBiometricUnlock = async (password: string, removed: boolean): Promise<boolean> => {
    if (!removed) {
      await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
      return true;
    }

    // Locked meanwhile: no prompt over the unlock screen, and the setting follows the removed credential.
    if (useSessionStore.getState().status !== SessionStatus.UNLOCKED) {
      await walletService.disableBiometricUnlock().catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
      return false;
    }

    try {
      await walletService.enableBiometricUnlock(password);
      return true;
    }
    catch {
      await walletService.disableBiometricUnlock().catch(() => undefined);
      return false;
    }
    finally {
      await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });
    }
  };

  const submit = async (): Promise<void> => {
    if (submittingRef.current) {
      return;
    }

    const current = verifiedPasswordRef.current ?? currentPassword;

    if (!current) {
      return;
    }

    const issue = findPasswordIssue(newPassword, { current, confirm: confirmPassword });

    if (issue === PasswordIssue.NOT_MATCH) {
      setConfirmError(PASSWORD_ISSUE_MESSAGE[issue]);
      return;
    }

    if (issue) {
      setNewError(PASSWORD_ISSUE_MESSAGE[issue]);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    let biometricUnlockRemoved: boolean;

    try {
      ({ biometricUnlockRemoved } = await walletService.changePassword(current, newPassword));
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.WEAK_PASSWORD)) {
        setNewError(error.message);
      }
      else {
        // The field comes back so its message shows; the biometric banner would replace it.
        verifiedPasswordRef.current = null;
        setVerifiedWith(undefined);
        setCurrentError(isAppError(error, AppErrorCode.INVALID_PASSWORD) ? 'Incorrect password.' : toErrorMessage(error));
      }

      // Nothing was saved after the escrowed password was removed, so it is re-armed with the current one.
      if (error instanceof PasswordNotChangedError) {
        if (!(await rearmBiometricUnlock(current, error.biometricUnlockRemoved))) {
          showToast(`${biometricLabel ?? 'Biometrics'} turned off for app access`, 'warning');
        }
      }
      else {
        // Other failures leave the credential; an unknown outcome removed it and turned the setting off.
        await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });

        if (error instanceof PasswordChangeUnconfirmedError && error.biometricUnlockRemoved) {
          showToast(`${biometricLabel ?? 'Biometrics'} turned off for app access`, 'warning');
        }
      }

      submittingRef.current = false;
      setSubmitting(false);
      return;
    }

    if (await rearmBiometricUnlock(newPassword, biometricUnlockRemoved)) {
      showToast('Password changed', 'success');
    }
    else {
      showToast(`Password changed, but ${biometricLabel ?? 'biometric'} unlock was turned off`, 'warning');
    }

    submittingRef.current = false;
    whenOnTop(() => navigation.goBack());
  };

  const handleBack = (): void => {
    if (!submittingRef.current) {
      navigation.goBack();
    }
  };

  const handleChangeCurrentPassword = (value: string): void => {
    setCurrentPassword(value);
    setCurrentError(undefined);
  };

  const handleChangeNewPassword = (value: string): void => {
    setNewPassword(value);
    setNewError(undefined);
  };

  const handleChangeConfirmPassword = (value: string): void => {
    setConfirmPassword(value);
    setConfirmError(undefined);
  };

  return (
    <ChangePasswordPage
      currentPassword={currentPassword}
      newPassword={newPassword}
      confirmPassword={confirmPassword}
      strength={strength}
      onChangeCurrentPassword={handleChangeCurrentPassword}
      onChangeNewPassword={handleChangeNewPassword}
      onChangeConfirmPassword={handleChangeConfirmPassword}
      currentError={currentError}
      newError={newError}
      confirmError={confirmError}
      submitting={submitting}
      onSubmit={submit}
      onBack={handleBack}
      currentVerifiedWith={verifiedWith}
      currentBiometric={biometricOption && { ...biometricOption, onPress: verifyCurrentWithBiometrics }}
      currentPasswordRef={currentInputRef}
      newPasswordRef={newInputRef}
    />
  );
};
