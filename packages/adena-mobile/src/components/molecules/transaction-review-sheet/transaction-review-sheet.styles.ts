import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  caps: { textTransform: 'uppercase', letterSpacing: 0.4 },
  headline: { gap: spacing.space8, paddingBottom: spacing.space8 },
  headlineRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.space8 },
  headlineValue: { flexShrink: 1, fontSize: 56, lineHeight: 64, letterSpacing: -1.4 },
  // Inverted card: the primary action color with inverse text, as in the design.
  recipient: { gap: spacing.space4, padding: spacing.space20, borderRadius: radius.surface, backgroundColor: colors.action.primary },
  inverseMuted: { color: colors.text.inverse, opacity: 0.72 },
}));
