import { StyleSheet } from 'react-native';

import { spacing } from '../../../theme';

export const styles = StyleSheet.create({
  list: { gap: spacing.space32, paddingTop: spacing.space24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  lines: { gap: spacing.space8 },
});
