import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { ImportMethodPage } from '../../../components/pages';
import { FEATURES } from '../../../config/features';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { useCloudProvider } from '../use-cloud-restore';

export const ImportMethodScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'ImportMethod'>): ReactElement => {
  const clearOnboarding = useOnboardingStore(state => state.clear);
  const restoreProvider = useCloudProvider({ forRestore: true });

  const handleRecoveryPhrase = (): void => {
    clearOnboarding();
    navigation.navigate('ImportWallet');
  };

  const handleCloudBackup = (): void => {
    clearOnboarding();
    navigation.navigate('RestoreBackup');
  };

  // A wallet can start from Ledger accounts alone; the password is set after they are picked.
  const handleHardware = (): void => {
    clearOnboarding();
    navigation.navigate('ConnectLedger');
  };

  return (
    <ImportMethodPage
      onRecoveryPhrase={handleRecoveryPhrase}
      cloudProviderName={restoreProvider}
      onCloudBackup={handleCloudBackup}
      onHardware={FEATURES.ledger ? handleHardware : undefined}
      onBack={navigation.goBack}
    />
  );
};
