import { StyleSheet } from 'react-native';

import { spacing } from '../../../theme';

export const TOKEN_ICON_SIZE = 36;
export const SWAP_ICON_SIZE = 32;

export const styles = StyleSheet.create({
  typeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  swapTypeRow: { gap: spacing.space8 },
  typeTexts: { flex: 1, gap: 2 },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  date: { flexShrink: 1 },
  rows: { gap: spacing.space4 },
  dividedRow: { paddingVertical: spacing.space8 },
  // Swap block: sides, arrow and their lines all 8pt apart.
  swap: { gap: spacing.space8 },
  swapSide: { gap: spacing.space8 },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space4, paddingVertical: spacing.space8 },
});
