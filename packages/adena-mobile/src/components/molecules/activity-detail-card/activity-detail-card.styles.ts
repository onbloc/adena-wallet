import { StyleSheet } from 'react-native';

import { spacing } from '../../../theme';

export const styles = StyleSheet.create({
  body: { gap: spacing.space16 },
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  typeTexts: { flex: 1, gap: 2 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  date: { flexShrink: 1 },
  rows: { gap: spacing.space4 },
  dividedRow: { paddingVertical: spacing.space8 },
  swap: { gap: spacing.space12 },
  swapSide: { gap: spacing.space4 },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space4, paddingVertical: spacing.space8 },
});
