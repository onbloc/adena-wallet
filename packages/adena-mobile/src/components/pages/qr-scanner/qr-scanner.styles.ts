import { StyleSheet } from 'react-native';

import { fixedColors, makeStyles, radius, spacing } from '../../../theme';

const CORNER_SIZE = 56;
const CORNER_STROKE = 3;

// Camera preview stays dark in both schemes.
export const styles = StyleSheet.create({
  viewport: {
    aspectRatio: 1,
    borderRadius: radius.surface,
    overflow: 'hidden',
    backgroundColor: fixedColors.black,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { width: '72%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', width: CORNER_SIZE, height: CORNER_SIZE, borderColor: fixedColors.white },
  topLeft: { top: 0, left: 0, borderTopWidth: CORNER_STROKE, borderLeftWidth: CORNER_STROKE, borderTopLeftRadius: radius.surface },
  topRight: { top: 0, right: 0, borderTopWidth: CORNER_STROKE, borderRightWidth: CORNER_STROKE, borderTopRightRadius: radius.surface },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: CORNER_STROKE, borderLeftWidth: CORNER_STROKE, borderBottomLeftRadius: radius.surface },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: CORNER_STROKE, borderRightWidth: CORNER_STROKE, borderBottomRightRadius: radius.surface },
  scanLine: { width: '72%', height: CORNER_STROKE, borderRadius: radius.circle, backgroundColor: fixedColors.white },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  hint: { color: fixedColors.white, position: 'absolute', bottom: spacing.space12, left: spacing.space12, right: spacing.space12 },
  photos: { alignItems: 'center' },
});

export const useStyles = makeStyles(colors => ({
  card: { padding: spacing.space24, borderRadius: radius.sheet, backgroundColor: colors.background.subtle },
}));
