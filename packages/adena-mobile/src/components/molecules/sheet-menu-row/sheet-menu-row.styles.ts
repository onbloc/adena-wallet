import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  row: {
    minHeight: sizes.assetRow,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  pressed: { opacity: 0.6 },
  texts: { flex: 1, gap: spacing.space4 },
  value: { flexShrink: 0 },
}));
