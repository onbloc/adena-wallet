import { makeStyles, radius, sizes, spacing, typography } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  field: {
    minHeight: sizes.control,
    borderRadius: radius.input,
    paddingLeft: spacing.space12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    backgroundColor: colors.background.pressed,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  focused: { borderColor: colors.border.focus, backgroundColor: colors.background.surface },
  // No lineHeight: on iOS it pushes single-line input text below the field's center.
  input: { fontFamily: typography.body.fontFamily, fontSize: typography.body.fontSize, flex: 1, paddingVertical: 0 },
}));
