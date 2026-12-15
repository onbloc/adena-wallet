import { StyleSheet } from 'react-native';

import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.space8 },
  field: {
    flex: 1,
    minHeight: sizes.touchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space8,
    borderRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border.input,
    backgroundColor: colors.background.surface,
  },
  fieldDisabled: { backgroundColor: colors.background.subtle },
  text: { fontSize: 16, lineHeight: 22, includeFontPadding: false },
  sizer: { opacity: 0 },
  input: { ...StyleSheet.absoluteFill, padding: 0, textAlignVertical: 'top' },
}));
