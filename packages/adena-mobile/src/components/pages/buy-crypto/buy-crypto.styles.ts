import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  body: { flex: 1 },
  bodyContent: { gap: spacing.space16, paddingBottom: spacing.space8 },
  // Hero amount, matching the send amount page.
  amount: { fontSize: 64, lineHeight: 72, letterSpacing: -1.6 },
  amountPlaceholder: { color: colors.text.secondary },
  tokenRow: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: sizes.touchTarget - spacing.space8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    borderRadius: radius.smallControl,
  },
  tokenRowPressed: { backgroundColor: colors.background.pressed },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, paddingVertical: spacing.space12, borderRadius: radius.smallControl },
  choiceTexts: { flex: 1, gap: 2 },
  estimate: { flexShrink: 1 },
  presets: { flexDirection: 'row', gap: spacing.space12 },
  preset: {
    flex: 1,
    height: sizes.control,
    borderRadius: radius.circle,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.action.secondary,
  },
  presetPressed: { backgroundColor: colors.action.secondaryPressed },
}));
