import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';
import { Screen, TopBar } from '../../molecules';
import { useStyles } from './backup-complete.styles';

export interface BackupCompletePageProps {
  // e.g. "iCloud" or "Google Drive".
  providerName: string;
  onBack: () => void;
}

export const BackupCompletePage = ({ providerName, onBack }: BackupCompletePageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Screen scrollable={false} header={<TopBar onBack={onBack} />} testID='backup-complete'>
      <View style={styles.body} accessible accessibilityRole='header' accessibilityLabel={`Backed up to ${providerName}`}>
        <View style={styles.badge}>
          <Icon name='check' size={24} color={colors.icon.primary} />
        </View>
        <Text variant='title' align='center'>{`Backed up to ${providerName}`}</Text>
      </View>
    </Screen>
  );
};
