import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

const TRACK_HEIGHT = 4;

export const useStyles = makeStyles(colors => ({
  card: {
    gap: spacing.space12,
    padding: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.input,
  },
  header: { gap: spacing.space4 },
  item: {
    gap: spacing.space8,
    padding: spacing.space12,
    borderRadius: radius.input,
    backgroundColor: colors.background.subtle,
  },
  itemHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  icons: { flexDirection: 'row', alignItems: 'center' },
  overlap: { marginLeft: -spacing.space8 },
  titles: { flex: 1 },
  track: { height: TRACK_HEIGHT, borderRadius: TRACK_HEIGHT / 2, backgroundColor: colors.border.subtle, overflow: 'hidden' },
  fill: { height: TRACK_HEIGHT, backgroundColor: colors.status.success },
  rows: { gap: spacing.space4 },
}));
