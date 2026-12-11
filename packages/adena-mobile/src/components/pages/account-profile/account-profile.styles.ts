import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.background.canvas },
  content: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, gap: spacing.space12 },
  assetList: { gap: spacing.space12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.space16 },
  gridCell: { width: '48%' },
  menu: { gap: spacing.space4 },
}));
