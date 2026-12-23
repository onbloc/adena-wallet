import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  texts: { flex: 1, gap: spacing.space4 },
  sheetActions: { flexDirection: 'row', gap: spacing.space12 },
  sheetAction: { flex: 1 },
  walletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    height: sizes.assetRow,
    paddingHorizontal: spacing.space12,
    borderRadius: radius.input,
    backgroundColor: colors.background.subtle,
  },
  walletName: { flex: 1 },
  acknowledge: { gap: spacing.space4 },
  // Lines up with the checkbox label.
  acknowledgeNote: { paddingLeft: 28 },
}));
