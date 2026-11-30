import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  body: { flex: 1 },
  bodyContent: { gap: spacing.space16, paddingBottom: spacing.space8 },
  amountBlock: { gap: spacing.space8 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space16 },
  // Hero amount, larger than the display role.
  amount: { flexShrink: 1, fontSize: 64, lineHeight: 72, letterSpacing: -1.6 },
  tokenSelector: {
    height: sizes.touchTarget,
    borderRadius: radius.circle,
    paddingLeft: spacing.space8,
    paddingRight: spacing.space12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    backgroundColor: colors.background.subtle,
  },
  tokenSelectorPressed: { backgroundColor: colors.background.pressed },
  availableRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tokenList: { flexGrow: 0 },
  tokenListContent: { gap: spacing.space12 },
  reviewAmount: { alignItems: 'center', gap: spacing.space4 },
  reviewAmountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space12, alignSelf: 'stretch' },
  reviewAmountLabel: { flexShrink: 1 },
  reviewRecipient: { gap: spacing.space4, paddingVertical: spacing.space8 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.space16, paddingTop: spacing.space8 },
  totalValue: { flexShrink: 1, textAlign: 'right' },
}));
