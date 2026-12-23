import { makeStyles, radius, sizes, spacing, typography } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  field: {
    minHeight: sizes.control,
    borderRadius: radius.input,
    paddingLeft: spacing.space12,
    paddingRight: spacing.space4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    backgroundColor: colors.action.secondary,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  pill: {
    minHeight: sizes.searchPill,
    borderRadius: radius.circle,
    paddingLeft: spacing.space16,
    gap: spacing.space12,
    backgroundColor: colors.background.subtle,
  },
  focused: { borderColor: colors.border.focus, backgroundColor: colors.background.surface },
  // No lineHeight, and fill the field height so iOS centers the single-line text.
  input: { fontFamily: typography.input.fontFamily, fontSize: typography.input.fontSize, flex: 1, alignSelf: 'stretch', paddingVertical: 0 },
}));
