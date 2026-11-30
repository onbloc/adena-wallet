import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.background.canvas },
  content: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space24, gap: spacing.space8 },
  rows: { gap: spacing.space4 },
  footer: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12 },
}));
