import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const PROFILE_AVATAR = 80;
const BAND_HEIGHT = 96;
const AVATAR_RING = 4;

export const useStyles = makeStyles(colors => ({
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
    // The avatar and the action share a center line on the band's bottom edge.
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sizes.screenInset,
    marginTop: -(PROFILE_AVATAR / 2 + AVATAR_RING),
  },
  avatarRing: { borderRadius: radius.circle, borderWidth: AVATAR_RING, borderColor: colors.background.canvas },
  details: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, gap: spacing.space4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  title: { flexShrink: 1 },
  addressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space4 },
  address: { flexShrink: 1 },
  pill: {
    height: sizes.controlCompact,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    paddingHorizontal: spacing.space20,
    borderRadius: radius.circle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
}));
