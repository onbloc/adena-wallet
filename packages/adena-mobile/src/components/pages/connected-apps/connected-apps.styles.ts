import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  title: { flex: 1, marginLeft: spacing.space8 },
  list: { gap: spacing.space8 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 88,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
    paddingHorizontal: spacing.space16,
  },
  // The app's initial (26/34 SemiBold) centered in a 48pt column.
  logo: { width: 48, alignItems: 'center', justifyContent: 'center' },
  texts: { flex: 1, gap: spacing.space4 },
}));
