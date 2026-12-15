import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    gap: spacing.space16,
    marginTop: spacing.space8,
    paddingTop: spacing.space20,
    paddingBottom: spacing.space16,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  cardButton: { backgroundColor: colors.background.pressed },
  sheetActions: { flexDirection: 'row', gap: spacing.space12, marginTop: spacing.space8 },
  sheetAction: { flex: 1 },
}));
