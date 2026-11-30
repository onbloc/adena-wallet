import { StyleSheet } from 'react-native';

import { spacing } from '../../../theme';

export const styles = StyleSheet.create({
  grid: { gap: spacing.space12 },
  row: { flexDirection: 'row', gap: spacing.space12 },
  cell: { flex: 1 },
});
