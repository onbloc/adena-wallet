import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { gap: spacing.space8 },
  // Inverted pill, as in the design's URL bar.
  pill: { minHeight: sizes.control, justifyContent: 'center', borderRadius: radius.input, backgroundColor: colors.action.primary, paddingHorizontal: spacing.space16 },
  host: { fontSize: 15, lineHeight: 20 },
}));
