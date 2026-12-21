import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(() => ({
  hiddenSection: { gap: spacing.space20 },
  hiddenHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space8, minHeight: sizes.touchTarget },
  // Small centered link under the hidden list.
  learnMore: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: spacing.space8, minHeight: sizes.touchTarget, paddingHorizontal: spacing.space12 },
  pressed: { opacity: 0.6 },
}));
