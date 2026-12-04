import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

const AVATAR = 96;
const BADGE = 32;

export const useStyles = makeStyles(colors => ({
  saved: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingBottom: spacing.space16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.space16, paddingBottom: spacing.space24 },
  texts: { flex: 1, gap: 2 },
  // Camera badge overlaps the avatar's bottom-right edge, as in the design.
  badge: { position: 'absolute', right: -spacing.space4, bottom: -spacing.space4, borderRadius: radius.circle, borderWidth: 2, borderColor: colors.background.canvas },
}));

export const AVATAR_SIZE = AVATAR;
export const BADGE_SIZE = BADGE;
