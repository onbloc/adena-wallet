import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    gap: spacing.space4,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.action.primary,
  },
  plain: { gap: spacing.space4 },
  label: { letterSpacing: 0.2 },
  valueRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  value: { flexShrink: 1 },
  caption: { opacity: 0.75 },
}));
