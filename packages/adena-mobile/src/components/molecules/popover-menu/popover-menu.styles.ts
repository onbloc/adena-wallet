import { elevation, fontFamily, makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  backdrop: { flex: 1 },
  // Dims the screen behind a menu opened from a pressed card.
  dimmed: { backgroundColor: colors.overlay.scrim },
  // Copy of the pressed card drawn over the scrim, cut to the part visible where it scrolls.
  liftedClip: { position: 'absolute', overflow: 'hidden' },
  lifted: { position: 'absolute' },
  menu: {
    position: 'absolute',
    minWidth: 200,
    paddingHorizontal: spacing.space4,
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
    ...elevation.overlay,
  },
  cardMenu: { minWidth: 240 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 47,
    paddingHorizontal: spacing.space12,
  },
  divider: { height: 1, backgroundColor: colors.border.subtle },
  pressed: { backgroundColor: colors.background.pressed },
  label: { fontFamily: fontFamily.semiBold, fontSize: 16, lineHeight: 22 },
}));
