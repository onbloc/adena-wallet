import { fontFamily, makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  body: { flex: 1 },
  bodyContent: { gap: spacing.space8, paddingBottom: spacing.space8 },
  pressed: { backgroundColor: colors.background.pressed },
  dimmed: { opacity: 0.6 },
  recipient: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, borderRadius: radius.smallControl },
  recipientTexts: { flex: 1, gap: spacing.space4 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space16, paddingTop: spacing.space8 },
  // Hero amount on the amount and review screens: 64 Bold, larger than the display role.
  heroAmount: { flexShrink: 1, fontFamily: fontFamily.bold, fontSize: 64, lineHeight: 83, letterSpacing: -1.28 },
  // Plain selector without a pill: 24pt icon, symbol and a 16pt chevron.
  tokenSelector: {
    minHeight: sizes.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
  },
  balanceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  fiat: { flex: 1 },
  available: { flexShrink: 1 },
  memoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: sizes.chip, borderRadius: radius.smallControl },
  memoValue: { flex: 1, textAlign: 'right' },
  feeLine: { flexDirection: 'row', justifyContent: 'center', gap: spacing.space8, minHeight: 18 },
  tokenList: { flexGrow: 0 },
  tokenListContent: { gap: spacing.space8 },
  caps: { textTransform: 'uppercase' },
  reviewAmount: { gap: spacing.space8, paddingVertical: spacing.space24 },
  reviewAmountRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.space12 },
  // Inverted card: the primary action color with inverse text, as in the design.
  reviewRecipient: { gap: spacing.space8, padding: spacing.space20, borderRadius: radius.surface, backgroundColor: colors.action.primary },
  toLabel: { opacity: 0.65 },
  toAddress: { opacity: 0.75 },
  // 56pt rows closed by a hairline.
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.space16,
    minHeight: 56,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  reviewRowWrap: { paddingVertical: spacing.space8 },
  reviewRowText: { flexShrink: 1 },
  reviewRowNetwork: { flexGrow: 1, flexShrink: 1 },
  // A value that no longer fits beside its label (long key, large text) moves to its own line.
  reviewRowBreakable: { flexWrap: 'wrap', alignContent: 'center', rowGap: spacing.space4, paddingVertical: spacing.space8 },
  reviewRowValue: { flex: 1, minWidth: 200, alignItems: 'flex-end', gap: spacing.space4 },
}));
