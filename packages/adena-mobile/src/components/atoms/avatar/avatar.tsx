import React, { ReactElement } from 'react';
import { Image, View } from 'react-native';

import { AvatarColor } from '../../../domain/account';
import { avatarColors, TypographyRole } from '../../../theme';
import { getInitials } from '../../../utils/address';
import { Text } from '../text';
import { useStyles } from './avatar.styles';

const LARGE_AVATAR = 56;

export interface AvatarProps {
  name: string;
  size?: number;
  // An account's picked color; "ink" and unset use the primary action color.
  color?: AvatarColor;
  // Profile photo (data URI); initials on the color are the fallback.
  imageUri?: string;
  // Text shown instead of the name's initials.
  label?: string;
  // Initials style; by default it follows the size.
  labelVariant?: TypographyRole;
}

export const Avatar = ({ name, size = 32, color, imageUri, label, labelVariant }: AvatarProps): ReactElement => {
  const styles = useStyles();
  const background = color === undefined || color === AvatarColor.INK ? undefined : avatarColors[color];

  return (
    <View style={[styles.base, { width: size, height: size }, background !== undefined && { backgroundColor: background }]}>
      {imageUri
        ? <Image source={{ uri: imageUri }} style={styles.image} resizeMode='cover' accessibilityIgnoresInvertColors testID='avatar-photo' />
        : <Text variant={labelVariant ?? (size >= LARGE_AVATAR ? 'section' : 'tab')} color='inverse' style={background !== undefined && styles.onColor}>{label ?? getInitials(name)}</Text>}
    </View>
  );
};
