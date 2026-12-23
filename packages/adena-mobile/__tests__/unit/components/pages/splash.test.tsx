import { screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { assets } from '../../../../src/assets';
import { SplashPage } from '../../../../src/components/pages';
import { LAUNCH_BACKGROUND } from '../../../../src/components/pages/splash/splash.styles';
import { ThemePreference } from '../../../../src/domain/preferences';
import { AppThemeContext } from '../../../../src/hooks/use-app-theme';
import { renderPage } from './render-page';

const background = () => StyleSheet.flatten(screen.getByTestId('splash').props.style).backgroundColor;
const logo = () => screen.getByTestId('splash-logo').props.source;

describe('SplashPage', () => {
  it('shows the launch logo with an accessible label', async () => {
    await renderPage(<SplashPage />);

    expect(screen.getByLabelText('Adena')).toBeTruthy();
    expect(background()).toBe(LAUNCH_BACKGROUND.light);
  });

  it.each([
    [ThemePreference.LIGHT, '#FFFFFF', assets.adenaLogoLight],
    [ThemePreference.DARK, '#121212', assets.adenaLogo],
  ] as const)('follows the %s theme like the native launch screen', async (preference, color, source) => {
    await renderPage(
      <AppThemeContext value={{ preference, scheme: preference === ThemePreference.DARK ? 'dark' : 'light' }}>
        <SplashPage />
      </AppThemeContext>,
    );

    expect(background()).toBe(color);
    expect(logo()).toBe(source);
  });
});
