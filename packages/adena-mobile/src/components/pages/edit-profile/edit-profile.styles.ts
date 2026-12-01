import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

const AVATAR = 80;
const BADGE = 32;

export const useStyles = makeStyles(colors => ({
  saved: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    paddingBottom: spacing.space12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.space16, paddingBottom: spacing.space12 },
  texts: { flex: 1, gap: 2 },
  // Camera badge hangs off the avatar's bottom edge, as in the design.
  badge: { position: 'absolute', bottom: -spacing.space8, alignSelf: 'center', borderRadius: radius.circle, borderWidth: 2, borderColor: colors.background.canvas },
  options: { gap: spacing.space4 },
}));

export const AVATAR_SIZE = AVATAR;
export const BADGE_SIZE = BADGE;
