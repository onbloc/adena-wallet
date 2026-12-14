import { useFocusEffect } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';
import { Linking } from 'react-native';

import { WelcomePage } from '../../../components/pages';
import { ADENA_LINKS } from '../../../config/endpoints';
import { useContainer } from '../../../di/container-provider';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useBiometricStatusQuery } from '../../../queries/wallet.queries';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { useToastStore } from '../../../stores/toast.store';
import { useCloudProvider } from '../use-cloud-restore';

export const WelcomeScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'Welcome'>): ReactElement => {
  const { walletService } = useContainer();
  const setMnemonic = useOnboardingStore(state => state.setMnemonic);
  const clearOnboarding = useOnboardingStore(state => state.clear);
  const restoreProvider = useCloudProvider({ forRestore: true });
  const showToast = useToastStore(state => state.show);

  // Prefetched so the protect and password steps render with biometric support already known.
  useBiometricStatusQuery();

  // Backing out to the start drops a phrase or decrypted backup that was entered and then abandoned.
  useFocusEffect(clearOnboarding);

  const handleCreateWallet = (): void => {
    setMnemonic(walletService.generateMnemonic());
    navigation.navigate('BackupMethod');
  };

  // With a single import method the chooser is skipped.
  const handleImportWallet = (): void => {
    setMnemonic(null);
    navigation.navigate(restoreProvider ? 'ImportMethod' : 'ImportWallet');
  };

  const openLink = (url: string): void => {
    Linking.openURL(url).catch(() => showToast('Couldn’t open the link', 'error', { placement: 'top' }));
  };

  return (
    <WelcomePage
      onCreateWallet={handleCreateWallet}
      onImportWallet={handleImportWallet}
      onOpenTerms={() => openLink(ADENA_LINKS.termsOfService)}
      onOpenPrivacy={() => openLink(ADENA_LINKS.privacyPolicy)}
    />
  );
};
