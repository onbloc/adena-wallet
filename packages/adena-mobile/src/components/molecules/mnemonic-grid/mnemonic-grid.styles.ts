import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.space12, rowGap: spacing.space12 },
  // Two columns: each cell takes half the row minus half the column gap.
  cell: {
    flexBasis: '45%',
    flexGrow: 1,
    maxWidth: '50%',
    minHeight: sizes.controlCompact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingHorizontal: spacing.space12,
    borderRadius: radius.smallControl,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.subtle,
  },
  surfaceCell: { backgroundColor: colors.background.canvas },
  index: { minWidth: 20 },
  plain: { gap: spacing.space12 },
  showMore: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space4, paddingTop: spacing.space4 },
  columns: { flexDirection: 'row', gap: spacing.space12 },
  column: { flex: 1, gap: spacing.space12 },
  plainCell: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: 26 },
  plainIndex: { minWidth: 20, fontSize: 14 },
  plainWord: { flex: 1 },
}));
