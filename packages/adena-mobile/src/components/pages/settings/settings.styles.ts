import { StyleSheet } from 'react-native';

import { sizes, spacing } from '../../../theme';

export const styles = StyleSheet.create({
  groups: { gap: spacing.space16 },
  // Sheet rows sit on the sheet surface without the card fill.
  option: { flexDirection: 'row', alignItems: 'center', minHeight: sizes.assetRow, gap: spacing.space12 },
  optionTexts: { flex: 1, gap: 2 },
  optionTitle: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.space8 },
  options: { gap: spacing.space4 },
});
