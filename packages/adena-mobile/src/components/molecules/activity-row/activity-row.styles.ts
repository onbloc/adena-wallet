import { StyleSheet } from 'react-native';

import { makeStyles, sizes, spacing } from '../../../theme';

// Flat timeline row with a hairline below, as on the Activity tab.
export const useStyles = makeStyles(colors => ({
  row: {
    minHeight: sizes.assetRow,
    paddingVertical: spacing.space12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  pressed: { backgroundColor: colors.background.pressed },
  texts: { flex: 1, gap: 2 },
  trailing: { maxWidth: '45%', alignItems: 'flex-end', gap: 2 },
}));
