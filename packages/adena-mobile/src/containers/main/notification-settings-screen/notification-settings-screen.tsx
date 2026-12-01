import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { NotificationSettingsPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { NotificationPreferenceKey } from '../../../domain/preferences';
import { usePreference } from '../../../hooks/use-preference';
import { MainStackParamList } from '../../../navigation/types';

export const NotificationSettingsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'NotificationSettings'>): ReactElement => {
  const { preferenceService } = useContainer();
  const notifyTransactions = usePreference('notifyTransactions');
  const notifyDappRequests = usePreference('notifyDappRequests');
  const notifySecurityAlerts = usePreference('notifySecurityAlerts');

  const handleToggle = (key: NotificationPreferenceKey, value: boolean): void => {
    preferenceService.update({ [key]: value });
  };

  return (
    <NotificationSettingsPage
      values={{ notifyTransactions, notifyDappRequests, notifySecurityAlerts }}
      onToggle={handleToggle}
      onBack={navigation.goBack}
    />
  );
};
