import React, { ReactElement } from 'react';
import { Image, useWindowDimensions, View } from 'react-native';

import { assets } from '../../../assets';
import { Button, Text, Wordmark } from '../../atoms';
import { Screen, TokenImage } from '../../molecules';
import { ARC_ASPECT, useStyles } from './welcome.styles';

export interface WelcomePageProps {
  onCreateWallet: () => void;
  onImportWallet: () => void;
  // Import is waiting for the cloud check before choosing where to go.
  importing?: boolean;
  onOpenTerms?: () => void;
  onOpenPrivacy?: () => void;
}

export const WelcomePage = ({ onCreateWallet, onImportWallet, importing = false, onOpenTerms, onOpenPrivacy }: WelcomePageProps): ReactElement => {
  const styles = useStyles();
  const { width } = useWindowDimensions();

  return (
    <Screen
      scrollable={false}
      backdrop={<Image source={assets.welcomeArc} style={{ width, height: width / ARC_ASPECT }} resizeMode='stretch' accessibilityElementsHidden importantForAccessibility='no-hide-descendants' />}
      footer={(
        <>
          <View style={styles.tokens} accessibilityElementsHidden importantForAccessibility='no-hide-descendants'>
            <TokenImage symbol='ATONE' localIcon='atone' size={40} />
            <TokenImage symbol='GNOT' localIcon='gnot' size={56} />
            <TokenImage symbol='PHOTON' localIcon='photon' size={40} />
          </View>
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
    >
      <View style={styles.brand}>
        <Wordmark width={180} />
      </View>
    </Screen>
  );
};
