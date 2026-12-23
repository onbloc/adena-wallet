import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { gap: spacing.space12, marginBottom: spacing.space8 },
  eyebrow: { fontSize: 14, letterSpacing: 0.4 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.space16 },
  title: { flex: 1 },
  iconTile: {
    width: 44,
    height: 44,
    borderRadius: radius.surface,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
}));
