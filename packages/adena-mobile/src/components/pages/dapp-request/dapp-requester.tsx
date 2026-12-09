import React, { ReactElement } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';
import { NOTICE_ICON_SIZE, useStyles } from './dapp-requester.styles';

export interface DappRequesterProps {
  // Callback origin declared by the request itself.
  origin?: string;
  // Android launching package reported by the system.
  callerPackage?: string;
  // Off only when a fuller "Unverified app" notice follows.
  identityNotice?: boolean;
  style?: StyleProp<ViewStyle>;
}

const HOST = /^[a-z][a-z\d+.-]*:\/\/(?:[^@/?#]*@)?([^/?#]+)/i;

// "https://app.example.com" -> "app.example.com"; scheme-only origins ("exampleapp:") stay as they are.
export const hostOf = (origin: string): string => HOST.exec(origin)?.[1] ?? origin;

// URL bar with the requesting site's host, and the Android caller when the system reported one.
export const DappRequester = ({ origin, callerPackage, identityNotice = true, style }: DappRequesterProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={[styles.root, style]}>
      <View style={styles.pill}>
        {/* Truncated at the start, so the registrable domain at the end always shows. */}
        <Text variant='body' color='inverse' numberOfLines={1} ellipsizeMode='head' style={styles.host} testID='dapp-origin'>
          {origin ? hostOf(origin) : '-'}
        </Text>
      </View>
      {callerPackage ? <Text variant='meta' color='secondary' testID='dapp-caller'>{`Opened by ${callerPackage} (reported by Android)`}</Text> : null}
      {identityNotice
        ? (
            <View accessibilityRole='alert' style={styles.notice} testID='dapp-identity-notice'>
              <Icon name='info' size={NOTICE_ICON_SIZE} color={colors.icon.primary} />
              <Text variant='meta' color='secondary' style={styles.noticeText}>
                <Text variant='meta' color='warning'>Unverified app. </Text>
                The address above is provided by the app. Make sure you trust it.
              </Text>
            </View>
          )
        : null}
    </View>
  );
};
