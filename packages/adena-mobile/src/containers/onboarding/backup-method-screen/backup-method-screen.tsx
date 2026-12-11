import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useCallback } from 'react';

import { BackupMethodPage } from '../../../components/pages';
import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { useCloudProvider } from '../use-cloud-restore';

export const BackupMethodScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'BackupMethod'>): ReactElement => {
  const setBackupPassword = useOnboardingStore(state => state.setBackupPassword);
  const wordCount = useOnboardingStore(state => state.mnemonic?.split(' ').length);
  const cloudProvider = useCloudProvider({ forRestore: false });

  // Coming back here means a new choice, so a backup password picked before is dropped.
  useFocusEffect(useCallback(() => setBackupPassword(null), [setBackupPassword]));

  return (
    <BackupMethodPage
      cloudProviderName={cloudProvider}
      wordCount={wordCount}
      onCloudBackup={() => navigation.navigate('BackupPassword')}
      onManualBackup={() => navigation.navigate('BackupPhrase')}
      onBackUpLater={() => navigation.navigate(AFTER_WALLET_SETUP)}
      onBack={navigation.goBack}
    />
  );
};
