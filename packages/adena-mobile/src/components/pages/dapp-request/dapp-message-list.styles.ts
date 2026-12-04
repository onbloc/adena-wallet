import { Platform, StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  message: {
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.subtle,
    padding: spacing.space16,
    gap: spacing.space4,
  },
  kind: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: 32 },
  toggleLabel: { flex: 1 },
  file: { gap: spacing.space4, paddingTop: spacing.space4 },
  fileHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space8 },
  fileName: { flex: 1 },
  code: {
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 12,
    lineHeight: 17,
    color: colors.text.primary,
    // Canvas sits darker than the message card in dark mode and matches the surface in light.
    backgroundColor: colors.background.canvas,
    borderRadius: radius.input,
    padding: spacing.space8,
  },
}));
