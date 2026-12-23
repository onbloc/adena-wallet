import { makeStyles, radius } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  hero: {
    height: 180,
    borderRadius: radius.surface,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
}));
