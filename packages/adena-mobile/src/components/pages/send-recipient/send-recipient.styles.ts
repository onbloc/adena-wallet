import { StyleSheet } from 'react-native';

import { spacing } from '../../../theme';

export const styles = StyleSheet.create({
  // One flat stack: the label and each row 16pt apart, like the sections themselves.
  section: { gap: spacing.space16 },
});
