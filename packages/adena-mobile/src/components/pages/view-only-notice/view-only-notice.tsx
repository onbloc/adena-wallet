import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { FEATURES } from '../../../config/features';
import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { Screen, TopBar } from '../../molecules';
import { useStyles } from './view-only-notice.styles';

export interface ViewOnlyNoticePageProps {
  onSwitchWallet: () => void;
  onBack: () => void;
}

// Stands in for screens that sign (send, swap, buy) while a view-only wallet is selected.
export const ViewOnlyNoticePage = ({ onSwitchWallet, onBack }: ViewOnlyNoticePageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={<Button label='Switch wallet' onPress={onSwitchWallet} testID='view-only-switch' />}
    >
      <View style={styles.body} testID='view-only-notice'>
        <View style={styles.icon}>
          <Icon name='eye' size={28} color={colors.icon.primary} />
        </View>
        <Text variant='section' align='center'>This is a view-only wallet</Text>
        <Text variant='body' color='secondary' align='center'>
          {FEATURES.swap
            ? 'You can’t send, swap or buy with it. Switch to a wallet you own to continue.'
            : 'You can’t send with it. Switch to a wallet you own to continue.'}
        </Text>
      </View>
    </Screen>
  );
};
