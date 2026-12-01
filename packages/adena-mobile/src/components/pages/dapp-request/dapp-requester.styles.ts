import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { gap: spacing.space12 },
  // Inverted pill, as in the design's URL bar.
  pill: { borderRadius: radius.input, backgroundColor: colors.action.primary, paddingHorizontal: spacing.space16, paddingVertical: spacing.space12, gap: 2 },
}));
