import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  items: { gap: spacing.space8 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 88,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  itemLabel: { flex: 1 },
  // Looks like an empty text field; pressing it starts choosing the password.
  fieldLike: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: spacing.space16,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border.input,
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.space32 },
  footer: { gap: spacing.space8 },
  sheetActions: { flexDirection: 'row', gap: spacing.space12, marginTop: spacing.space8 },
  sheetAction: { flex: 1 },
}));
