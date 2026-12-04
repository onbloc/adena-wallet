import { makeStyles, radius } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  viewOnly: {
    borderRadius: radius.circle,
    backgroundColor: colors.background.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
