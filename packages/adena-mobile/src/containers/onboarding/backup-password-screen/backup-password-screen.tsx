import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useRef, useState } from 'react';

import { BackupPasswordPage, BackupPasswordStep } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { cloudProviderName } from '../../../presenters/cloud-backup.presenter';
import { BACKUP_PASSWORD_ISSUE_MESSAGE, BackupPasswordStrength, evaluateBackupPassword, findBackupPasswordIssue, PasswordIssue } from '../../../security/password-policy';
import { useOnboardingStore } from '../../../stores/onboarding.store';

const STRENGTH_LABEL: Record<BackupPasswordStrength, string> = {
  weak: 'This password is too weak',
  good: 'This is a good password',
  strong: 'This is a strong password',
};

// The password is kept in memory until the wallet exists; the backup is written right after it is created.
export const BackupPasswordScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'BackupPassword'>): ReactElement => {
  const { cloudBackupService } = useContainer();
  const setBackupPassword = useOnboardingStore(state => state.setBackupPassword);
  const [step, setStep] = useState<BackupPasswordStep>('create');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [confirmError, setConfirmError] = useState<string>();
  const [saveSheetVisible, setSaveSheetVisible] = useState(false);
  const acceptedRef = useRef(false);
  const strength = password ? evaluateBackupPassword(password).strength : undefined;

  const handleSubmit = (): void => {
    if (step === 'create') {
      const issue = findBackupPasswordIssue(password);

      if (issue) {
        setPasswordError(BACKUP_PASSWORD_ISSUE_MESSAGE[issue]);
        return;
      }

      setConfirmPassword('');
      setConfirmError(undefined);
      setStep('confirm');
      return;
    }

    const issue = findBackupPasswordIssue(password, { confirm: confirmPassword });

    if (issue === PasswordIssue.NOT_MATCH) {
      setConfirmError(BACKUP_PASSWORD_ISSUE_MESSAGE[issue]);
      return;
    }

    if (issue) {
      setStep('create');
      setPasswordError(BACKUP_PASSWORD_ISSUE_MESSAGE[issue]);
      return;
    }

    setSaveSheetVisible(true);
  };

  const handleSaveContinue = (): void => {
    acceptedRef.current = true;
    setSaveSheetVisible(false);
  };

  // Moves on once the sheet is gone, so the next screen is not pushed under it.
  const handleSaveDismissed = (): void => {
    if (acceptedRef.current) {
      acceptedRef.current = false;
      setBackupPassword(password);
      navigation.navigate(AFTER_WALLET_SETUP);
    }
  };

  // Back from the confirm step returns to choosing the password.
  const handleBack = (): void => {
    if (step === 'confirm') {
      setStep('create');
      return;
    }

    navigation.goBack();
  };

  return (
    <BackupPasswordPage
      providerName={cloudProviderName(cloudBackupService.provider)}
      step={step}
      password={password}
      confirmPassword={confirmPassword}
      onChangePassword={(value) => {
        setPassword(value);
        setPasswordError(undefined);
      }}
      onChangeConfirmPassword={(value) => {
        setConfirmPassword(value);
        setConfirmError(undefined);
      }}
      strength={strength && { label: STRENGTH_LABEL[strength], color: strength === 'weak' ? 'error' : 'success' }}
      passwordError={passwordError}
      confirmError={confirmError}
      onSubmit={handleSubmit}
      onBack={handleBack}
      savePasswordSheet={{
        visible: saveSheetVisible,
        password,
        onBack: () => setSaveSheetVisible(false),
        onContinue: handleSaveContinue,
        onDismissed: handleSaveDismissed,
      }}
    />
  );
};
