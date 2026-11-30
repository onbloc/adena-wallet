import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const PROFILE_AVATAR = 80;
const BAND_HEIGHT = 96;
const AVATAR_RING = 4;

export const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.background.canvas },
  band: { backgroundColor: colors.background.subtle },
  bandBar: {
    height: BAND_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: sizes.screenInset,
    paddingTop: spacing.space8,
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: sizes.screenInset,
    marginTop: -(PROFILE_AVATAR / 2 + AVATAR_RING),
  },
  avatarRing: { borderRadius: radius.circle, borderWidth: AVATAR_RING, borderColor: colors.background.canvas },
  send: {
    height: sizes.controlCompact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    marginBottom: spacing.space4,
    paddingHorizontal: spacing.space20,
    borderRadius: radius.circle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  content: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, gap: spacing.space12 },
  addressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space4 },
  address: { flexShrink: 1 },
  assetList: { gap: spacing.space12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.space16 },
  gridCell: { width: '48%' },
  menu: { gap: spacing.space4 },
}));
