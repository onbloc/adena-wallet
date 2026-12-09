import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { gap: spacing.space8, marginBottom: spacing.space8 },
  eyebrow: { fontSize: 14, letterSpacing: 0.4 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.space12 },
  title: { flex: 1 },
  iconTile: {
    width: 44,
    height: 44,
    borderRadius: radius.input,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
  description: { fontSize: 14, lineHeight: 20 },
}));
