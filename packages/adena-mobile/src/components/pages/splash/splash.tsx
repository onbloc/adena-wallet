import React, { ReactElement } from 'react';
import { Image, StatusBar, View } from 'react-native';

import { assets } from '../../../assets';
import { styles } from './splash.styles';

export interface SplashPageProps {
  accessibilityLabel?: string;
}

// Same dark canvas as the native launch screen in both themes, so the hand-off shows no change.
export const SplashPage = ({ accessibilityLabel = 'Adena' }: SplashPageProps): ReactElement => (
  <View style={styles.container} accessible accessibilityRole='image' accessibilityLabel={accessibilityLabel} testID='splash'>
    <StatusBar barStyle='light-content' />
    <Image source={assets.adenaLogo} style={styles.logo} />
  </View>
);
