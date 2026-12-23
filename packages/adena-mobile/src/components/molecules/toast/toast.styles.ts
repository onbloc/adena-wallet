import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 52,
    paddingLeft: spacing.space16,
    paddingRight: spacing.space8,
    paddingVertical: spacing.space8,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
  },
  banner: { minHeight: 64 },
  message: { flex: 1 },
}));
