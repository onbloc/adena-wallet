import { StyleSheet } from 'react-native';

import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  row: {
    minHeight: sizes.assetRow,
    paddingVertical: spacing.space12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  pressed: { backgroundColor: colors.background.pressed },
  texts: { flex: 1, gap: spacing.space4 },
}));
