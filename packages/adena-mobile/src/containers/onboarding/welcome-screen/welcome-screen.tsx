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
import { useCloudProviderDecision } from '../use-cloud-restore';

export const WelcomeScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'Welcome'>): ReactElement => {
  const { walletService } = useContainer();
  const setMnemonic = useOnboardingStore(state => state.setMnemonic);
  const clearOnboarding = useOnboardingStore(state => state.clear);
  const restore = useCloudProviderDecision({ forRestore: true });
  const showToast = useToastStore(state => state.show);

  // Prefetched so the protect and password steps render with biometric support already known.
  useBiometricStatusQuery();

  // Backing out to the start drops a phrase or decrypted backup that was entered and then abandoned.
  useFocusEffect(clearOnboarding);

  const handleCreateWallet = (): void => {
    restore.cancel();
    setMnemonic(walletService.generateMnemonic());
    navigation.navigate('BackupMethod');
  };

  // With a single import method the chooser is skipped; a cloud check still running is waited for (bounded),
  // and one that does not answer in time keeps the chooser, which shows the cloud option once it does.
  const handleImportWallet = (): void => {
    setMnemonic(null);
    restore.run(({ name, timedOut }) => navigation.navigate(name || timedOut ? 'ImportMethod' : 'ImportWallet'));
  };

  const openLink = (url: string): void => {
    Linking.openURL(url).catch(() => showToast('Couldn’t open the link', 'error', { placement: 'top' }));
  };

  return (
    <WelcomePage
      onCreateWallet={handleCreateWallet}
      onImportWallet={handleImportWallet}
      importing={restore.waiting}
      onOpenTerms={() => openLink(ADENA_LINKS.termsOfService)}
      onOpenPrivacy={() => openLink(ADENA_LINKS.privacyPolicy)}
    />
  );
};
