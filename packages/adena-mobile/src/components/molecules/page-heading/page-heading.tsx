import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Text } from '../../atoms';
import { useStyles } from './page-heading.styles';

export interface PageHeadingProps {
  // Uppercase step label above the title, e.g. "IMPORT / RECOVERY PHRASE".
  eyebrow?: string;
  title: string;
  description?: string;
  // Small glyph tile at the top-right of the title.
  icon?: IconName;
}

export const PageHeading = ({ eyebrow, title, description, icon }: PageHeadingProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.root}>
      {eyebrow && <Text variant='meta' color='secondary' style={styles.eyebrow}>{eyebrow.toUpperCase()}</Text>}
      <View style={styles.titleRow}>
        <Text variant='largeTitle' accessibilityRole='header' style={styles.title}>{title}</Text>
        {icon && (
          <View style={styles.iconTile}>
            <Icon name={icon} size={24} color={colors.icon.primary} />
          </View>
        )}
      </View>
      {description && <Text variant='meta' color='secondary' style={styles.description}>{description}</Text>}
    </View>
  );
};
