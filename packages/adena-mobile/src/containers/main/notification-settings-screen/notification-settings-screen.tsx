import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useState } from 'react';
import { Linking } from 'react-native';

import { IconName } from '../../../components/atoms';
import { NotificationSettingsPage } from '../../../components/pages';
import { FEATURES } from '../../../config/features';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { availableTopicOptions, isNotificationTopic, NotificationPermission, NotificationTopic } from '../../../domain/notification';
import { useNotificationSettings } from '../../../hooks/use-notification-settings';
import { MainStackParamList } from '../../../navigation/types';
import { useToastStore } from '../../../stores/toast.store';

const ICONS: Record<NotificationTopic, IconName> = {
  received: 'receive',
  sent: 'send',
  swap: 'swap',
};

// The change is saved locally either way; the server keeps the last registration until a sync succeeds.
const reportSyncError = (error: unknown): void => useToastStore.getState().show(`Notifications not updated: ${toErrorMessage(error)}`, 'error');

export const NotificationSettingsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'NotificationSettings'>): ReactElement => {
  const { notificationService } = useContainer();
  const { settings, removalPending, permission, refreshPermission } = useNotificationSettings();
  // Set once the OS refused a request, so a not-yet-asked Android 13 device is not told to open settings.
  const [permissionRefused, setPermissionRefused] = useState(false);

  const handleToggleEnabled = (value: boolean): void => {
    notificationService.setEnabled(value)
      .then(result => setPermissionRefused(value && result !== NotificationPermission.GRANTED), reportSyncError)
      .finally(refreshPermission);
  };

  const handleToggleTopic = (topic: string, value: boolean): void => {
    if (isNotificationTopic(topic)) {
      notificationService.setTopic(topic, value).catch(reportSyncError);
    }
  };

  const permissionDenied = permission === NotificationPermission.DENIED && (permissionRefused || settings.enabled);
  const alert = permission === NotificationPermission.UNAVAILABLE
    ? { title: 'Notifications are unavailable', description: 'This build is not set up for push notifications.' }
    : permissionDenied
      ? { title: 'Notifications are turned off for Adena', description: 'Allow them in your device settings to get alerts.' }
      : removalPending
        ? {
            title: 'Notifications are still being turned off',
            description: 'Adena could not reach the server yet, so alerts and connected app requests may still arrive. It tries again when you open Adena.',
          }
        : undefined;

  return (
    <NotificationSettingsPage
      // The saved choice, so it can still be turned off while the OS blocks delivery.
      enabled={settings.enabled}
      topics={availableTopicOptions(FEATURES.swap).map(option => ({
        topic: option.topic,
        title: option.name,
        description: option.description,
        icon: ICONS[option.topic],
        value: settings.topics[option.topic],
      }))}
      alert={alert}
      onOpenSystemSettings={permissionDenied ? (): void => void Linking.openSettings().catch(() => undefined) : undefined}
      onToggleEnabled={handleToggleEnabled}
      onToggleTopic={handleToggleTopic}
      onBack={navigation.goBack}
    />
  );
};
