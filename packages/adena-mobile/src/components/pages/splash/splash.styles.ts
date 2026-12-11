import { StyleSheet } from 'react-native';

// Matches the native launch screen in every theme: a centered 400pt image (the 128pt logo glyph in a wide glow
// that fades into the logo's background color), which may overflow narrow screens.
export const LAUNCH_LOGO_SIZE = 400;
export const LAUNCH_BACKGROUND = '#121212';

export const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: LAUNCH_BACKGROUND },
  logo: { width: LAUNCH_LOGO_SIZE, height: LAUNCH_LOGO_SIZE },
});
