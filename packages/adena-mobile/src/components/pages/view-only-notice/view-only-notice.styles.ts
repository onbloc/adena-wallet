import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  body: { alignItems: 'center', gap: spacing.space12, paddingTop: spacing.space32, paddingHorizontal: spacing.space16 },
  icon: {
    width: 56,
    height: 56,
    borderRadius: radius.circle,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
}));
