import React, { ReactElement, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';
import { useStyles } from './dapp-permissions.styles';

export interface DappPermissionView {
  label: string;
  allowed: boolean;
}

// What approving a connect request grants: the address and public key, and asking for approvals.
export const CONNECT_PERMISSIONS: DappPermissionView[] = [
  { label: 'View your address and balance', allowed: true },
  { label: 'Request transaction approvals', allowed: true },
  { label: 'Move funds without permission', allowed: false },
];

export const DappPermissions = ({ permissions }: { permissions: DappPermissionView[] }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(true);

  const handleToggle = (): void => setExpanded(value => !value);

  return (
    <View style={styles.card}>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel='App permissions'
        accessibilityState={{ expanded }}
        onPress={handleToggle}
        style={styles.header}
        testID='dapp-permissions-toggle'
      >
        <Icon name='globe' size={20} color={colors.icon.primary} />
        <Text variant='body' style={styles.title}>App permissions</Text>
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={20} color={colors.icon.primary} />
      </Pressable>
      {expanded && permissions.map(permission => (
        <View key={permission.label} style={styles.item}>
          <Icon
            name={permission.allowed ? 'check' : 'close'}
            size={18}
            color={permission.allowed ? colors.status.success : colors.status.error}
          />
          <Text variant='body' style={styles.title}>{permission.label}</Text>
        </View>
      ))}
    </View>
  );
};
