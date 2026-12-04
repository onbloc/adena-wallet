import React, { ReactElement, useState } from 'react';
import { View } from 'react-native';

import { getInitials } from '../../../utils/address';
import { IconButton, Text } from '../../atoms';
import { Dialog, EmptyState, PopoverMenu, Screen, TopBar } from '../../molecules';
import { useStyles } from './connected-apps.styles';

export interface ConnectedAppItem {
  origin: string;
  name: string;
  detail: string;
}

export interface ConnectedAppsPageProps {
  apps: ConnectedAppItem[];
  onDisconnect: (origin: string) => void;
  // "Disconnect all" in the menu is hidden without it.
  onDisconnectAll?: () => void;
  onBack: () => void;
}

export const ConnectedAppsPage = ({ apps, onDisconnect, onDisconnectAll, onBack }: ConnectedAppsPageProps): ReactElement => {
  const styles = useStyles();
  const [editing, setEditing] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const isEditing = editing && apps.length > 0;

  const handleToggleEdit = (): void => setEditing(value => !value);

  const handleConfirmAll = (): void => {
    setConfirmAll(false);
    setEditing(false);
    onDisconnectAll?.();
  };

  const handleCancelAll = (): void => setConfirmAll(false);

  const menu = apps.length > 0 && (
    <PopoverMenu
      testID='connected-apps-menu'
      items={[
        ...(onDisconnectAll
          ? [{ key: 'disconnect-all', label: 'Disconnect all', destructive: true, onPress: (): void => setConfirmAll(true), testID: 'connected-apps-disconnect-all' }]
          : []),
        { key: 'edit', label: isEditing ? 'Done' : 'Edit', onPress: handleToggleEdit, testID: 'connected-apps-edit' },
      ]}
    />
  );

  return (
    <Screen
      header={(
        <TopBar
          onBack={onBack}
          // Smaller than the shared drill-down title, as in the design.
          leading={<Text variant='section' numberOfLines={1} accessibilityRole='header' style={styles.title}>Manage connections</Text>}
          trailing={menu || undefined}
        />
      )}
    >
      {apps.length === 0 && <EmptyState title='No connected apps' description='Apps you connect to Adena appear here.' />}
      <View style={styles.list}>
        {apps.map((app) => {
          const handlePress = (): void => onDisconnect(app.origin);

          return (
            <View key={app.origin} style={styles.card}>
              <View style={styles.logo}>
                <Text variant='section'>{getInitials(app.name).slice(0, 1)}</Text>
              </View>
              <View style={styles.texts}>
                <Text variant='row' numberOfLines={1}>{app.name}</Text>
                <Text variant='meta' color='secondary' numberOfLines={1}>{app.origin}</Text>
                <Text variant='meta' color='secondary'>{app.detail}</Text>
              </View>
              {isEditing && (
                <IconButton icon='minusCircle' accessibilityLabel={`Disconnect ${app.name}`} onPress={handlePress} testID={`connected-app-remove-${app.origin}`} />
              )}
            </View>
          );
        })}
      </View>
      <Dialog
        visible={confirmAll}
        title='Disconnect all apps?'
        description='Every connected app loses access until you connect it again.'
        confirmLabel='Disconnect all'
        destructive
        onConfirm={handleConfirmAll}
        onCancel={handleCancelAll}
      />
    </Screen>
  );
};
