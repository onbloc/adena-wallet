import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.space20, paddingBottom: spacing.space32 * 3 },
  badge: {
    width: 56,
    height: 56,
    borderRadius: radius.circle,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
}));
