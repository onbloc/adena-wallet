import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.background.canvas },
  content: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, paddingBottom: spacing.space32, gap: spacing.space16 },
  head: { gap: spacing.space12 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  name: { flexShrink: 1 },
  balance: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.space12,
    paddingTop: spacing.space8,
    paddingBottom: spacing.space16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  balanceTexts: { flex: 1, gap: 2 },
  change: { minHeight: 18 },
  dimmed: { opacity: 0.5 },
  section: { gap: spacing.space8 },
  // Stat rows sit on the design's 48pt rhythm.
  rows: { gap: spacing.space8 },
  readMore: { alignSelf: 'center', paddingVertical: spacing.space8, minHeight: sizes.touchTarget, justifyContent: 'center' },
  footer: { flexDirection: 'row', gap: spacing.space12, paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, paddingBottom: sizes.footerBottom },
  // Up to three equal buttons; the default inset truncates "Receive" on 375pt screens.
  action: { flex: 1, paddingHorizontal: spacing.space8 },
  unavailable: { alignItems: 'center', paddingVertical: spacing.space32 },
}));
