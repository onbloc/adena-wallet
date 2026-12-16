import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  base: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: spacing.space4,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space12,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.subtle,
  },
}));
