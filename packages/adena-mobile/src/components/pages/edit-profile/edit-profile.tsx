import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { ACCOUNT_NAME_MAX_LENGTH, AvatarColor } from '../../../domain/account';
import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Avatar, Button, Icon, IconButton, Text } from '../../atoms';
import { BottomSheet, ListRow, PopoverMenu, Screen, TextField, TopBar } from '../../molecules';
import { AVATAR_SIZE, BADGE_SIZE, useStyles } from './edit-profile.styles';

export interface EditProfilePageProps {
  name: string;
  address: string;
  // Resolved fallback background when there is no photo; undefined uses the default.
  avatarColor?: AvatarColor;
  // Data URI of the pending profile photo.
  avatarPhoto?: string;
  onChangePhoto: () => void;
  // Choose/Remove options, shown only while a photo is set.
  photoSheetVisible: boolean;
  onChoosePhoto: () => void;
  onRemovePhoto: () => void;
  onClosePhotoSheet: () => void;
  onPhotoSheetDismissed?: () => void;
  onChangeName: (value: string) => void;
  nameError?: string;
  canSave: boolean;
  // Inline confirmation after the last save, until the next edit.
  saved?: boolean;
  onSave: () => void;
  onBack: () => void;
}

export const EditProfilePage = (props: EditProfilePageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Screen
      header={(
        <TopBar
          title='Edit profile'
          onBack={props.onBack}
          trailing={props.avatarPhoto
            ? <PopoverMenu items={[{ key: 'remove-photo', label: 'Remove photo', destructive: true, onPress: props.onRemovePhoto }]} testID='edit-profile-more' />
            : undefined}
        />
      )}
      footer={<Button label='Save' disabled={!props.canSave} onPress={props.onSave} testID='edit-profile-save' />}
    >
      {props.saved && (
        <View accessibilityRole='alert' style={styles.saved} testID='edit-profile-saved'>
          <Icon name='check' size={18} color={colors.icon.primary} />
          <Text variant='meta'>Profile updated</Text>
        </View>
      )}
      <View style={styles.identity}>
        <View>
          <Avatar name={props.name} size={AVATAR_SIZE} color={props.avatarColor} imageUri={props.avatarPhoto} />
          <View style={styles.badge}>
            <IconButton icon='camera' variant='surface' size={BADGE_SIZE} accessibilityLabel='Change profile photo' onPress={props.onChangePhoto} />
          </View>
        </View>
        <View style={styles.texts}>
          <Text variant='title' numberOfLines={1}>{props.name || ' '}</Text>
          <Text variant='meta' color='secondary' tabular>{formatAddress(props.address)}</Text>
        </View>
      </View>
      <TextField
        label='Account name'
        value={props.name}
        onChangeText={props.onChangeName}
        maxLength={ACCOUNT_NAME_MAX_LENGTH}
        returnKeyType='done'
        submitBehavior='blurAndSubmit'
        onSubmitEditing={props.canSave ? props.onSave : undefined}
        error={props.nameError}
      />
      <BottomSheet visible={props.photoSheetVisible} title='Choose photo' onClose={props.onClosePhotoSheet} onDismissed={props.onPhotoSheetDismissed}>
        <View style={styles.options}>
          <ListRow leadingIcon='camera' label='Choose from camera roll' showChevron={false} onPress={props.onChoosePhoto} />
          <ListRow leadingIcon='trash' label='Remove photo' destructive showChevron={false} onPress={props.onRemovePhoto} />
        </View>
      </BottomSheet>
    </Screen>
  );
};
