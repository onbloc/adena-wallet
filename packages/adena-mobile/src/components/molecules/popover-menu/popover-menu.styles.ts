import { elevation, fontFamily, makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  backdrop: { flex: 1 },
  menu: {
    position: 'absolute',
    minWidth: 180,
    paddingVertical: spacing.space4,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
    ...elevation.overlay,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    paddingHorizontal: spacing.space12,
    paddingVertical: spacing.space12,
  },
  pressed: { backgroundColor: colors.background.pressed },
  label: { fontFamily: fontFamily.medium, fontSize: 14 },
}));
