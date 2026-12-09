import React, { ReactElement } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

import { Text } from '../../atoms';
import { useStyles } from './dapp-requester.styles';

export interface DappRequesterProps {
  // Callback origin declared by the request itself.
  origin?: string;
  // Android launching package reported by the system.
  callerPackage?: string;
  style?: StyleProp<ViewStyle>;
}

const HOST = /^[a-z][a-z\d+.-]*:\/\/(?:[^@/?#]*@)?([^/?#]+)/i;

// "https://app.example.com" -> "app.example.com"; scheme-only origins ("exampleapp:") stay as they are.
export const hostOf = (origin: string): string => HOST.exec(origin)?.[1] ?? origin;

// URL bar with the requesting site's host, and the Android caller when the system reported one.
export const DappRequester = ({ origin, callerPackage, style }: DappRequesterProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={[styles.root, style]}>
      <View style={styles.pill}>
        <Text variant='body' color='inverse' numberOfLines={1} style={styles.host} testID='dapp-origin'>
          {origin ? hostOf(origin) : '-'}
        </Text>
      </View>
      {callerPackage ? <Text variant='meta' color='secondary' testID='dapp-caller'>{`Opened by ${callerPackage} (reported by Android)`}</Text> : null}
    </View>
  );
};
