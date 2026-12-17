import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const QR_SIZE = 222;

export const useStyles = makeStyles(colors => ({
  body: { gap: spacing.space16 },
  qr: { alignItems: 'center', paddingTop: spacing.space16, paddingBottom: spacing.space4 },
  qrCompact: { paddingTop: spacing.space4, paddingBottom: 0 },
  network: {
    alignSelf: 'center',
    minHeight: sizes.chip,
    paddingHorizontal: spacing.space12,
    borderRadius: radius.circle,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
  },
  pressed: { backgroundColor: colors.background.pressed },
  networkName: { flexShrink: 1 },
  account: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, paddingVertical: spacing.space12 },
  accountTexts: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', gap: spacing.space8 },
  action: { flex: 1 },
}));
