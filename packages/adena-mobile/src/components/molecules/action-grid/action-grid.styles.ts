import { fontFamily, makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.space8 },
  tile: {
    flexBasis: '48%',
    flexGrow: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.space8,
    borderRadius: radius.input,
    backgroundColor: colors.background.subtle,
  },
  pressed: { backgroundColor: colors.background.pressed },
  label: { fontFamily: fontFamily.medium, fontSize: 14 },
}));
