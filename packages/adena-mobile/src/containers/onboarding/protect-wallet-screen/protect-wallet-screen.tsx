import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect } from 'react';

import { Screen, TopBar } from '../../../components/molecules';
import { ProtectWalletPage } from '../../../components/pages';
import { OnboardingStackParamList } from '../../../navigation/types';
import { useBiometricStatusQuery } from '../../../queries/wallet.queries';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { getBiometryLabel } from '../../../utils/biometry';

// Only records the choice for transactions, applied when the wallet is created. App access is turned on either way.
export const ProtectWalletScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'ProtectWallet'>): ReactElement => {
  const setProtectTransactions = useOnboardingStore(state => state.setProtectTransactions);
  const biometric = useBiometricStatusQuery();
  const label = getBiometryLabel(biometric.data?.kind ?? null);
  const unsupported = biometric.isError || (biometric.isSuccess && !label);

  // Devices without enrolled biometrics skip this step.
  useEffect(() => {
    if (unsupported) {
      setProtectTransactions(false);
      navigation.replace('CreatePassword');
    }
  }, [navigation, setProtectTransactions, unsupported]);

  if (!label) {
    return <Screen scrollable={false} header={<TopBar onBack={navigation.goBack} />} />;
  }

  const choose = (enable: boolean): void => {
    setProtectTransactions(enable);
    navigation.navigate('CreatePassword');
  };

  return (
    <ProtectWalletPage
      biometryLabel={label}
      onEnable={() => choose(true)}
      onSkip={() => choose(false)}
      onBack={navigation.goBack}
    />
  );
};
