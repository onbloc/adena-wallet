import React, { ReactElement } from 'react';
import { Image, StatusBar, View } from 'react-native';

import { assets } from '../../../assets';
import { useAppTheme } from '../../../hooks/use-app-theme';
import { LAUNCH_BACKGROUND, styles } from './splash.styles';

export interface SplashPageProps {
  accessibilityLabel?: string;
}

// Same canvas and logo as the native launch screen of the same theme, so the hand-off shows no change.
export const SplashPage = ({ accessibilityLabel = 'Adena' }: SplashPageProps): ReactElement => {
  const { scheme } = useAppTheme();

  return (
    <View style={[styles.container, { backgroundColor: LAUNCH_BACKGROUND[scheme] }]} accessible accessibilityRole='image' accessibilityLabel={accessibilityLabel} testID='splash'>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <Image source={scheme === 'dark' ? assets.adenaLogo : assets.adenaLogoLight} style={styles.logo} testID='splash-logo' />
    </View>
  );
};
