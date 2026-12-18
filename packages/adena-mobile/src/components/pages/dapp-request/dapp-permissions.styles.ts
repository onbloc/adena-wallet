import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
    paddingHorizontal: spacing.space16,
  },
  // A malicious site's grants are outlined in red.
  danger: { borderWidth: 1, borderColor: colors.status.error },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  list: {
    gap: spacing.space12,
    paddingTop: spacing.space12,
    paddingBottom: spacing.space16,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  title: { flex: 1 },
}));
