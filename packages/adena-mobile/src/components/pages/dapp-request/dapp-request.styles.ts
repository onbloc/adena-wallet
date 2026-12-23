import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  // Shrinks to the presenting sheet's max height; the body scrolls and the actions stay pinned.
  sheet: { flexShrink: 1, backgroundColor: colors.background.surface, paddingHorizontal: spacing.space24, paddingTop: spacing.space8 },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.circle, backgroundColor: colors.border.input, marginBottom: spacing.space16 },
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { gap: spacing.space16 },
  footer: { gap: spacing.space16, marginTop: spacing.space16 },
  actions: { flexDirection: 'row', gap: spacing.space12 },
  action: { flex: 1 },
}));
