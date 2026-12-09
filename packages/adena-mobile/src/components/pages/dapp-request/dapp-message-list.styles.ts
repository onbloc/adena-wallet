import { Platform } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const TOKEN_ICON_SIZE = 38;

export const useStyles = makeStyles(colors => ({
  message: {
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.subtle,
    padding: spacing.space16,
    gap: spacing.space4,
  },
  danger: { borderColor: colors.status.error },
  kind: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  label: { fontSize: 15, lineHeight: 20 },
  amountRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  amount: { flex: 1 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, minHeight: 40 },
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
