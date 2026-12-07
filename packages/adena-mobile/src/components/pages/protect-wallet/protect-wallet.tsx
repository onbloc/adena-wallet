import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon } from '../../atoms';
import { PageHeading, Screen, TopBar, TopBarTextButton } from '../../molecules';
import { useStyles } from './protect-wallet.styles';

export interface ProtectWalletPageProps {
  eyebrow?: string;
  // e.g. "Face ID" or "Fingerprint".
  biometryLabel: string;
  onEnable: () => void;
  onSkip: () => void;
  onBack: () => void;
}

export const ProtectWalletPage = ({ eyebrow, biometryLabel, onEnable, onSkip, onBack }: ProtectWalletPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Screen
      header={(
        <TopBar
          onBack={onBack}
          trailing={<TopBarTextButton label='Skip' onPress={onSkip} testID='protect-skip' />}
        />
      )}
      footer={<Button label={`Enable ${biometryLabel}`} onPress={onEnable} testID='protect-enable' />}
    >
      <PageHeading
        eyebrow={eyebrow}
        title='Protect your wallet'
        icon='lock'
        description={`Add an extra layer of security by using ${biometryLabel} to unlock Adena and confirm sensitive actions like viewing your recovery phrase.`}
      />
      <View style={styles.hero}>
        <Icon name='shield' size={64} color={colors.icon.primary} />
      </View>
    </Screen>
  );
};
