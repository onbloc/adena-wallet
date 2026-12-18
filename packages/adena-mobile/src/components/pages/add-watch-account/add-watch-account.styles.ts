import { fontFamily, makeStyles, radius, sizes, spacing, typography } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  fieldRow: { gap: spacing.space12 },
  field: {
    minHeight: sizes.control,
    borderRadius: radius.input,
    paddingHorizontal: spacing.space12,
    justifyContent: 'center',
    backgroundColor: colors.background.surface,
  },
  // No lineHeight on single-line input: on iOS it pushes the text below the field's center.
  input: { fontFamily: typography.body.fontFamily, fontSize: typography.body.fontSize, paddingVertical: 0 },
  paste: { alignSelf: 'flex-start' },
  info: { padding: spacing.space16, borderRadius: radius.surface, backgroundColor: colors.background.subtle },
  infoText: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 20 },
}));
