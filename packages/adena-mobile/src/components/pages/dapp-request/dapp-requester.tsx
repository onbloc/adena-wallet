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
  // The site is on the verified list and bound to this request's answer.
  verified?: boolean;
  // Off when the site is verified or a fuller notice about the app follows.
  identityNotice?: boolean;
  style?: StyleProp<ViewStyle>;
}

const HOST = /^[a-z][a-z\d+.-]*:\/\/(?:[^@/?#]*@)?([^/?#]+)/i;

// "https://app.example.com" -> "app.example.com"; scheme-only origins ("exampleapp:") stay as they are.
export const hostOf = (origin: string): string => HOST.exec(origin)?.[1] ?? origin;

// The requesting site's host with its verified mark, and the Android caller when the system reported one.
export const DappRequester = ({ origin, callerPackage, verified = false, identityNotice = true, style }: DappRequesterProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={[styles.root, style]}>
      <View style={styles.site}>
        {/* Truncated at the start, so the registrable domain at the end always shows. */}
        <Text variant='row' numberOfLines={1} ellipsizeMode='head' style={styles.host} testID='dapp-origin'>
          {origin ? hostOf(origin) : '-'}
        </Text>
        {verified ? <Text variant='meta' color='secondary' testID='dapp-verified'>Verified</Text> : null}
      </View>
      {callerPackage ? <Text variant='meta' color='secondary' testID='dapp-caller'>{`Opened by ${callerPackage} (reported by Android)`}</Text> : null}
      {identityNotice && !verified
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
