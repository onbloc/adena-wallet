import { StyleSheet } from 'react-native';

import { makeStyles, spacing } from '../../../theme';

export const styles = StyleSheet.create({
  section: { gap: spacing.space8 },
  // Flat result lists keep the 16pt column rhythm between the label and each row.
  flatSection: { gap: spacing.space16 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  collectionThumbnail: { width: 32, height: 32 },
});

export const useStyles = makeStyles(colors => ({
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  resultTexts: { flex: 1, gap: spacing.space4 },
  pressed: { opacity: 0.6 },
}));
