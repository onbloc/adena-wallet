import { makeStyles, radius, sizes, spacing, typography } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  field: {
    flex: 1,
    minHeight: sizes.control,
    borderRadius: radius.input,
    paddingHorizontal: spacing.space12,
    justifyContent: 'center',
    backgroundColor: colors.background.surface,
  },
  // No lineHeight on single-line input: on iOS it pushes the text below the field's center.
  input: { fontFamily: typography.body.fontFamily, fontSize: typography.body.fontSize, paddingVertical: 0 },
  info: { padding: spacing.space16, borderRadius: radius.surface, backgroundColor: colors.background.subtle },
}));
