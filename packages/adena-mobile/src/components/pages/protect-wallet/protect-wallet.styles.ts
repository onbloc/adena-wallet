import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  hero: {
    height: 180,
    marginTop: spacing.space16,
    borderRadius: radius.surface,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
}));
