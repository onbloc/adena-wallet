import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    gap: spacing.space4,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.action.primary,
  },
  label: { letterSpacing: 0.2 },
  caption: { opacity: 0.7 },
}));
