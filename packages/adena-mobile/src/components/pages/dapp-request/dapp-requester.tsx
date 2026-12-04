import React, { ReactElement } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';

import { Text } from '../../atoms';
import { InlineAlert } from '../../molecules';
import { useStyles } from './dapp-requester.styles';

export interface DappRequesterProps {
  dappName?: string;
  // Callback origin declared by the request itself.
  origin?: string;
  // Android launching package reported by the system.
  callerPackage?: string;
  style?: StyleProp<ViewStyle>;
}

// Origins are self-declared, so every request carries the unverified notice.
export const DappRequester = ({ dappName, origin, callerPackage, style }: DappRequesterProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={[styles.root, style]}>
      <View style={styles.pill}>
        {dappName ? <Text variant='row' color='inverse' numberOfLines={1}>{dappName}</Text> : null}
        {origin ? <Text variant='meta' color='inverse' numberOfLines={2} testID='dapp-origin'>{origin}</Text> : null}
      </View>
      {callerPackage ? <Text variant='meta' color='secondary' testID='dapp-caller'>{`Opened by ${callerPackage} (reported by Android)`}</Text> : null}
      <InlineAlert
        tone='warning'
        title='Unverified app'
        description='The name and return address are provided by the app. Make sure you trust it before proceeding.'
      />
    </View>
  );
};
