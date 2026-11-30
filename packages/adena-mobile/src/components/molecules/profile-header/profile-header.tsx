import React, { ReactElement, ReactNode } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AvatarColor } from '../../../domain/account';
import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Avatar, Icon, IconButton, IconName, Text } from '../../atoms';
import { PROFILE_AVATAR, useStyles } from './profile-header.styles';

export interface ProfileHeaderProps {
  address: string;
  avatarName: string;
  // Text instead of the name's initials, e.g. "Acc".
  avatarLabel?: string;
  avatarColor?: AvatarColor;
  avatarPhoto?: string;
  // Shown above the address, e.g. the account name.
  title?: string;
  // Beside the title, e.g. "Recovery phrase · #1".
  caption?: string;
  // Pill on the right of the avatar, e.g. Send.
  action?: ReactNode;
  onCopyAddress: () => void;
  onBack: () => void;
  // The "…" button is hidden without it.
  onOpenMenu?: () => void;
}

export interface ProfileActionButtonProps {
  label: string;
  icon?: IconName;
  onPress: () => void;
  testID?: string;
}

export const ProfileActionButton = ({ label, icon, onPress, testID }: ProfileActionButtonProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> =>
    [styles.pill, { backgroundColor: pressed ? colors.action.secondaryPressed : colors.background.canvas }];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={label} onPress={onPress} style={stylePressable} testID={testID}>
      {icon && <Icon name={icon} size={18} />}
      <Text variant='button'>{label}</Text>
    </Pressable>
  );
};

// Profile top: a tinted band with back and menu buttons, a large avatar over its edge, then the name and address.
export const ProfileHeader = (props: ProfileHeaderProps): ReactElement => {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <View>
      <View style={[styles.band, { paddingTop: insets.top }]}>
        <View style={styles.bandBar}>
          <IconButton icon='arrowLeft' variant='surface' accessibilityLabel='Back' onPress={props.onBack} />
          {props.onOpenMenu && (
            <IconButton icon='more' variant='surface' accessibilityLabel='More options' onPress={props.onOpenMenu} testID='profile-more' />
          )}
        </View>
      </View>
      <View style={styles.identity}>
        <View style={styles.avatarRing}>
          <Avatar name={props.avatarName} label={props.avatarLabel} color={props.avatarColor} imageUri={props.avatarPhoto} size={PROFILE_AVATAR} />
        </View>
        {props.action}
      </View>
      <View style={styles.details}>
        {props.title !== undefined && (
          <View style={styles.titleRow}>
            <Text variant='title' numberOfLines={1} style={styles.title}>{props.title}</Text>
            {props.caption && <Text variant='meta' color='secondary' numberOfLines={1}>{props.caption}</Text>}
          </View>
        )}
        <View style={styles.addressRow}>
          <Text
            variant={props.title === undefined ? 'section' : 'body'}
            color={props.title === undefined ? 'primary' : 'secondary'}
            numberOfLines={1}
            style={styles.address}
            accessibilityLabel={props.address}
          >
            {formatAddress(props.address)}
          </Text>
          <IconButton icon='copy' accessibilityLabel='Copy address' size={32} onPress={props.onCopyAddress} />
        </View>
      </View>
    </View>
  );
};
