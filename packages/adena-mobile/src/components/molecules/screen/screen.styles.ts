import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.background.canvas },
  minTop: { paddingTop: spacing.space12 },
  content: { paddingHorizontal: sizes.screenInset, paddingTop: sizes.contentTop, paddingBottom: spacing.space24, gap: spacing.space16 },
  fill: { flex: 1 },
  footer: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, paddingBottom: sizes.footerBottom, gap: spacing.space8 },
}));
