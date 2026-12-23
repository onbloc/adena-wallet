import React, { ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';
import { useStyles } from './dapp-permissions.styles';

export interface DappPermissionView {
  label: string;
  allowed: boolean;
}

// What approving a connect request grants: the address (so its balance and activity) and asking for approvals.
export const CONNECT_PERMISSIONS: DappPermissionView[] = [
  { label: 'View your balance and activity', allowed: true },
  { label: 'Request transaction approvals', allowed: true },
  { label: 'Move funds without permission', allowed: false },
];

export interface DappPermissionsProps {
  permissions: DappPermissionView[];
  // Red outline for a site flagged as malicious.
  danger?: boolean;
}

// The header collapses the list; the design keeps its chevron pointing right either way.
export const DappPermissions = ({ permissions, danger = false }: DappPermissionsProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(true);

  const handleToggle = (): void => setExpanded(value => !value);

  return (
    <View style={[styles.card, danger && styles.danger]} testID='dapp-permissions'>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel='App permissions'
        accessibilityState={{ expanded }}
        onPress={handleToggle}
        style={styles.header}
        testID='dapp-permissions-toggle'
      >
        <Text variant='row' style={styles.title}>App permissions</Text>
        <Icon name='chevronRight' size={20} color={colors.icon.primary} />
      </Pressable>
      {expanded && (
        <View style={styles.list}>
          {permissions.map(permission => (
            <View key={permission.label} style={styles.item}>
              <Icon
                name={permission.allowed ? 'check' : 'close'}
                size={16}
                color={permission.allowed ? colors.status.success : colors.status.error}
              />
              <Text variant='body' color={permission.allowed ? 'success' : 'error'} style={styles.title}>{permission.label}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};
