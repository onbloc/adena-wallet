import { StyleSheet } from 'react-native';

// Matches the native launch screen: centered 128pt logo on the logo's background color in every theme.
export const LAUNCH_LOGO_SIZE = 128;
export const LAUNCH_BACKGROUND = '#121212';

export const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: LAUNCH_BACKGROUND },
  logo: { width: LAUNCH_LOGO_SIZE, height: LAUNCH_LOGO_SIZE },
});
