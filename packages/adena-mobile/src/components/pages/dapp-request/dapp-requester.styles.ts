import { StyleSheet } from 'react-native';

import { makeStyles, spacing } from '../../../theme';

export const NOTICE_ICON_SIZE = 16;

export const useStyles = makeStyles(colors => ({
  root: { gap: spacing.space8 },
  // Host on the left, "Verified" on the right, closed by a hairline.
  site: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingBottom: spacing.space12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.input,
  },
  host: { flex: 1 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.space8 },
  noticeText: { flex: 1 },
}));
