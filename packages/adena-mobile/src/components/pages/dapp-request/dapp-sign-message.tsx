import React, { ReactElement } from 'react';
import { ScrollView, View } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';
import { Text } from '../../atoms';
import { InlineAlert } from '../../molecules';
import { hostOf } from './dapp-requester';

export interface DappSignMessageProps {
  message: string;
  purpose: string;
  // The site the proof is bound to.
  origin: string;
  // The app only declared that site, so another site may be asking in its name.
  siteDeclared?: boolean;
}

const useStyles = makeStyles(colors => ({
  card: {
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    padding: spacing.space16,
    gap: spacing.space12,
  },
  // Long messages scroll inside the card so the actions stay in reach.
  message: { maxHeight: 200 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.space16 },
  value: { flexShrink: 1 },
  root: { gap: spacing.space12 },
}));

// What a message signature covers: the text, its purpose and the site it is bound to.
export const DappSignMessage = ({ message, purpose, origin, siteDeclared = false }: DappSignMessageProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.root}>
      <View style={styles.card} testID='dapp-sign-message'>
        <Text variant='meta' color='secondary'>Message</Text>
        <ScrollView style={styles.message} nestedScrollEnabled keyboardShouldPersistTaps='handled'>
          <Text variant='body' selectable testID='dapp-sign-message-text'>{message}</Text>
        </ScrollView>
        <View style={styles.row}>
          <Text variant='meta' color='secondary'>Purpose</Text>
          <Text variant='meta' align='right' selectable style={styles.value}>{purpose}</Text>
        </View>
        <View style={styles.row}>
          <Text variant='meta' color='secondary'>Site</Text>
          <Text variant='meta' align='right' numberOfLines={1} ellipsizeMode='head' style={styles.value}>{hostOf(origin)}</Text>
        </View>
      </View>
      {siteDeclared
        ? (
            <View testID='dapp-sign-message-site-warning'>
              <InlineAlert
                tone='warning'
                title='Adena cannot confirm this site'
                description={`The app says it is ${hostOf(origin)}. Sign only if you started this on that site yourself.`}
              />
            </View>
          )
        : null}
      <Text variant='meta' color='warning' testID='dapp-sign-message-warning'>Be careful: this message may transfer assets</Text>
    </View>
  );
};
