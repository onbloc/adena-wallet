import React, { ReactElement } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { assets } from '../../../assets';
import { Button, Text, Wordmark } from '../../atoms';
import { Screen } from '../../molecules';
import { HOLOGRAM_HEIGHT, HOLOGRAM_WIDTH, useStyles } from './welcome.styles';

export interface WelcomePageProps {
  onCreateWallet: () => void;
  onImportWallet: () => void;
  // Import is waiting for the cloud check before choosing where to go.
  importing?: boolean;
  onOpenTerms?: () => void;
  onOpenPrivacy?: () => void;
}

const Hologram = assets.welcomeHologram;

export const WelcomePage = ({ onCreateWallet, onImportWallet, importing = false, onOpenTerms, onOpenPrivacy }: WelcomePageProps): ReactElement => {
  const styles = useStyles();
  const { height } = useWindowDimensions();

  return (
    <Screen
      scrollable={false}
      backdrop={(
        <View style={{ height }}>
          <View style={styles.hologram} accessibilityElementsHidden importantForAccessibility='no-hide-descendants'>
            <Hologram width={HOLOGRAM_WIDTH} height={HOLOGRAM_HEIGHT} />
          </View>
          <View style={styles.brand}>
            <Wordmark />
          </View>
        </View>
      )}
      footer={(
        <>
          <Button label='Create a wallet' onPress={onCreateWallet} testID='welcome-create' />
          <Button label='Add an existing wallet' tone='tertiary' loading={importing} loadingLabel='Add an existing wallet' onPress={onImportWallet} testID='welcome-import' />
          <Text variant='meta' color='secondary' align='center' style={styles.terms} testID='welcome-terms'>
            {'By continuing, I agree to the '}
            <Text variant='meta' color='secondary' accessibilityRole='link' onPress={onOpenTerms} suppressHighlighting={false}>Terms of Service</Text>
            {' and consent to the '}
            <Text variant='meta' color='secondary' accessibilityRole='link' onPress={onOpenPrivacy} suppressHighlighting={false}>Privacy Policy</Text>
            .
          </Text>
        </>
      )}
    />
  );
};
