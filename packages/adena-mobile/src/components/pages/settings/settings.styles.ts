import { StyleSheet } from 'react-native';

import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const styles = StyleSheet.create({
  groups: { gap: spacing.space16 },
  // Sheet rows sit on the sheet surface without the card fill.
  option: { flexDirection: 'row', alignItems: 'center', minHeight: sizes.assetRow, gap: spacing.space12 },
  optionTexts: { flex: 1, gap: 2 },
  options: { gap: spacing.space4 },
});

export const useSheetStyles = makeStyles(colors => ({
  // Theme: a radio and its title, the description under both.
  radioOption: { paddingVertical: spacing.space12, gap: spacing.space8 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, paddingHorizontal: spacing.space8 },
  radioOuter: { width: 20, height: 20, borderRadius: radius.circle, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  radioInner: { width: 10, height: 10, borderRadius: radius.circle },
  // Currency and language: hairline between rows.
  listOption: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.space8 },
  listDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.input },
  leadingToggles: { gap: spacing.space24, paddingVertical: spacing.space8 },
  leadingToggle: { gap: spacing.space12 },
}));
