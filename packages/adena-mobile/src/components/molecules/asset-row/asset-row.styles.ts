import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  row: {
    minHeight: sizes.assetRow,
    borderRadius: radius.input,
    paddingHorizontal: spacing.space12,
    paddingVertical: spacing.space8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
  },
  compact: { minHeight: sizes.assetRowCompact, paddingVertical: spacing.space4 },
  skeleton: { backgroundColor: colors.background.subtle },
  name: { flex: 1, gap: spacing.space4 },
  values: { alignItems: 'flex-end', gap: spacing.space4, maxWidth: '55%' },
}));
