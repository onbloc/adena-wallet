import { makeStyles, spacing } from '../../../theme';

export const NOTICE_ICON_SIZE = 16;

export const useStyles = makeStyles(() => ({
  root: { gap: spacing.space8 },
  // Host on the left, "Verified" on the right; a 31pt row right under the title.
  site: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 31,
    paddingVertical: spacing.space4,
  },
  host: { flex: 1 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.space8 },
  noticeText: { flex: 1 },
}));
