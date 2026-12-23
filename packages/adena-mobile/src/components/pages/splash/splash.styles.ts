import { StyleSheet } from 'react-native';

import type { ColorScheme } from '../../../domain/preferences';

// Matches the native launch screen, which follows the system appearance: a centered 400pt image (the 128pt logo
// glyph, with a wide glow in dark) on the logo background. It may overflow narrow screens.
export const LAUNCH_LOGO_SIZE = 400;
export const LAUNCH_BACKGROUND: Record<ColorScheme, string> = { light: '#FFFFFF', dark: '#121212' };

export const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: { width: LAUNCH_LOGO_SIZE, height: LAUNCH_LOGO_SIZE },
});
