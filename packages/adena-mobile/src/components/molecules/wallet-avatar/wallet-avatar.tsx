import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { AvatarColor } from '../../../domain/account';
import { useThemeColors } from '../../../theme';
import { Avatar, Icon } from '../../atoms';
import { useStyles } from './wallet-avatar.styles';

export interface WalletAvatarProps {
  name: string;
  size?: number;
  color?: AvatarColor;
  imageUri?: string;
  // View-only wallets show an eye instead of the account avatar.
  viewOnly?: boolean;
}

export const WalletAvatar = ({ name, size = 32, color, imageUri, viewOnly = false }: WalletAvatarProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  if (!viewOnly) {
    return <Avatar name={name} size={size} color={color} imageUri={imageUri} />;
  }

  return (
    <View style={[styles.viewOnly, { width: size, height: size }]} accessibilityLabel='View-only wallet' testID='wallet-avatar-view-only'>
      <Icon name='eye' size={Math.round(size * 0.6)} color={colors.icon.primary} />
    </View>
  );
};
