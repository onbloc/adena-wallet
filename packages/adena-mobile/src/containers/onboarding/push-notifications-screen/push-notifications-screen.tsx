import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { PushNotificationsPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { OnboardingStackParamList } from '../../../navigation/types';

// Enable shows the OS prompt; a refusal or sync failure only leaves notifications off (Settings > Notifications).
export const PushNotificationsScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'PushNotifications'>): ReactElement => {
  const { notificationService } = useContainer();

  const handleEnable = (): void => {
    notificationService.setEnabled(true)
      .catch(() => undefined)
      .finally(() => navigation.navigate('ProtectWallet'));
  };

  const handleSkip = (): void => {
    notificationService.setEnabled(false).catch(() => undefined);
    navigation.navigate('ProtectWallet');
  };

  return <PushNotificationsPage onEnable={handleEnable} onSkip={handleSkip} />;
};
