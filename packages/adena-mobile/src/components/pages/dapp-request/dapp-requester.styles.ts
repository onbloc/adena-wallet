import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const NOTICE_ICON_SIZE = 16;

export const useStyles = makeStyles(colors => ({
  root: { gap: spacing.space8 },
  // Inverted pill, as in the design's URL bar.
  pill: { minHeight: sizes.control, justifyContent: 'center', borderRadius: radius.input, backgroundColor: colors.action.primary, paddingHorizontal: spacing.space16 },
  host: { fontSize: 15, lineHeight: 20 },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.space8 },
  noticeText: { flex: 1 },
}));
