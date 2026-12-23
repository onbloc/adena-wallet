import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { BackupMethodPage } from '../../../components/pages';
import { APP_CONFIG } from '../../../config/app';
import { MainStackParamList } from '../../../navigation/types';
import { useCloudProvider } from '../../onboarding/use-cloud-restore';

// The backup Home asks for: a cloud backup, or writing the phrase down and verifying it. No skip here; back leaves.
export const BackupMethodScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'BackupMethod'>): ReactElement => {
  const cloudProvider = useCloudProvider({ forRestore: false });
  const { keyringId } = route.params;

  return (
    <BackupMethodPage
      cloudProviderName={cloudProvider}
      // Home asks only for wallets created here, which have 24 words.
      wordCount={(APP_CONFIG.mnemonicStrength / 32) * 3}
      onCloudBackup={() => navigation.navigate('CloudBackup', { start: true })}
      onManualBackup={() => navigation.navigate('RecoveryPhrase', { keyringId, backup: true })}
      onBack={navigation.goBack}
    />
  );
};
