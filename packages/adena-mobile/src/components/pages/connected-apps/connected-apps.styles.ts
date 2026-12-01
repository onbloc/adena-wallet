import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  title: { flex: 1, marginLeft: spacing.space8 },
  list: { gap: spacing.space8 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space16,
  },
  logo: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, gap: 2 },
}));
