import { elevation, makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 52,
    paddingLeft: spacing.space16,
    paddingRight: spacing.space4,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
    ...elevation.overlay,
  },
  banner: { minHeight: 64, paddingHorizontal: spacing.space20, gap: spacing.space16 },
  message: { flex: 1 },
}));
