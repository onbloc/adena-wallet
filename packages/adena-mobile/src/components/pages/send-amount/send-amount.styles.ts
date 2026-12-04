import { fontFamily, makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  body: { flex: 1 },
  bodyContent: { gap: spacing.space12, paddingBottom: spacing.space8 },
  pressed: { backgroundColor: colors.background.pressed },
  recipient: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, borderRadius: radius.smallControl },
  recipientTexts: { flex: 1, gap: 2 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space16, paddingTop: spacing.space8 },
  // Hero amount, larger than the display role.
  amount: { flexShrink: 1, fontSize: 64, lineHeight: 72, letterSpacing: -1.6 },
  tokenSelector: {
    height: sizes.touchTarget,
    borderRadius: radius.circle,
    paddingHorizontal: spacing.space8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
  },
  balanceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  fiat: { flex: 1 },
  available: { flexShrink: 1 },
  max: { fontFamily: fontFamily.semiBold },
  memoRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: sizes.chip, borderRadius: radius.smallControl },
  memoValue: { flex: 1, textAlign: 'right' },
  tokenList: { flexGrow: 0 },
  tokenListContent: { gap: spacing.space8 },
  caps: { textTransform: 'uppercase', letterSpacing: 0.4 },
  reviewAmount: { gap: spacing.space8, paddingBottom: spacing.space8 },
  reviewAmountRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.space8 },
  reviewAmountLabel: { flexShrink: 1, fontSize: 56, lineHeight: 64, letterSpacing: -1.4 },
  // Inverted card: the primary action color with inverse text, as in the design.
  reviewRecipient: { gap: spacing.space4, padding: spacing.space20, borderRadius: radius.surface, backgroundColor: colors.action.primary },
  inverseMuted: { color: colors.text.inverse, opacity: 0.72 },
}));
