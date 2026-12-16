import { StyleSheet } from 'react-native';

import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const styles = StyleSheet.create({
  groups: { gap: spacing.space32 },
  // Sheet rows sit on the sheet surface without the card fill.
  option: { flexDirection: 'row', alignItems: 'center', minHeight: sizes.assetRow, gap: spacing.space12 },
  optionTexts: { flex: 1, gap: 2 },
  options: { gap: spacing.space4 },
});

export const useSheetStyles = makeStyles(colors => ({
  // Theme: options 12pt apart; a 44pt radio row with the description 4pt under it.
  radioOptions: { gap: spacing.space12 },
  radioOption: { gap: spacing.space4 },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, minHeight: 44, paddingRight: spacing.space12 },
  radioOuter: { width: 20, height: 20, borderRadius: radius.circle, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  radioInner: { width: 10, height: 10, borderRadius: radius.circle },
  // Currency and language: hairline between rows.
  listOption: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.space8 },
  listDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.input },
  // Biometrics: a 44pt switch row with the description 8pt under it.
  leadingToggle: { gap: spacing.space8, paddingTop: spacing.space8, paddingBottom: spacing.space16 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: 44 },
  switchTarget: { width: 52, alignItems: 'center' },
}));
