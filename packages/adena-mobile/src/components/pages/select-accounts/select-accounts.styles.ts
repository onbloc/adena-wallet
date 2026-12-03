import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  list: { gap: spacing.space12, marginTop: spacing.space8 },
  row: {
    minHeight: 80,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  rowPressed: { backgroundColor: colors.background.pressed },
  texts: { flex: 1, gap: spacing.space4 },
  address: { fontSize: 14 },
  trailing: { alignItems: 'flex-end', gap: spacing.space8 },
  check: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  // Unselected rows keep a faint ring so the row still reads as toggleable.
  checkOff: { width: 20, height: 20, margin: 2, borderRadius: radius.circle, borderWidth: 1.5, borderColor: colors.border.subtle },
}));
