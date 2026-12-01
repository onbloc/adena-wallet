import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { PushNotificationsPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { allNotifications } from '../../../domain/preferences';
import { OnboardingStackParamList } from '../../../navigation/types';

// Records the opt-in only; each topic can be changed later in Settings > Notifications.
export const PushNotificationsScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'PushNotifications'>): ReactElement => {
  const { preferenceService } = useContainer();

  const choose = (enabled: boolean): void => {
    preferenceService.update(allNotifications(enabled));
    navigation.navigate('ProtectWallet');
  };

  return <PushNotificationsPage onEnable={() => choose(true)} onSkip={() => choose(false)} onBack={navigation.goBack} />;
};
