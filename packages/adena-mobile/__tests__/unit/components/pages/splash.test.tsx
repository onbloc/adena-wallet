import { screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import { SplashPage } from '../../../../src/components/pages';
import { LAUNCH_BACKGROUND } from '../../../../src/components/pages/splash/splash.styles';
import { ThemePreference } from '../../../../src/domain/preferences';
import { AppThemeContext } from '../../../../src/hooks/use-app-theme';
import { renderPage } from './render-page';

const background = () => StyleSheet.flatten(screen.getByTestId('splash').props.style).backgroundColor;

describe('SplashPage', () => {
  it('shows the launch logo on the logo background with an accessible label', async () => {
    await renderPage(<SplashPage />);

    expect(screen.getByLabelText('Adena')).toBeTruthy();
    expect(background()).toBe(LAUNCH_BACKGROUND);
  });

  it.each([ThemePreference.LIGHT, ThemePreference.DARK])('keeps the logo background in the %s theme', async (preference) => {
    await renderPage(
      <AppThemeContext value={{ preference, scheme: preference === ThemePreference.DARK ? 'dark' : 'light' }}>
        <SplashPage />
      </AppThemeContext>,
    );

    expect(background()).toBe(LAUNCH_BACKGROUND);
  });
});
