import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button, Spinner, Text } from '../../atoms';
import { ChatSwapView } from '../../view-models';
import { InlineAlert } from '../inline-alert';
import { KeyValueRow } from '../key-value-row';
import { useStyles } from './chat-swap-card.styles';

export interface ChatSwapCardProps {
  swap: ChatSwapView;
  onOpen?: () => void;
}

// A swap the assistant understood, with the estimate for its amount. The swap screen quotes it for real and asks for
// confirmation, so nothing is signed here.
export const ChatSwapCard = ({ swap, onOpen }: ChatSwapCardProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.card} testID='chat-swap'>
      <View style={styles.header}>
        <Text variant='row'>{swap.title}</Text>
        <Text variant='meta' color='secondary'>{swap.flow ? 'Review and confirm each transaction in Swap.' : 'An estimate. Nothing is swapped until you confirm on the swap screen.'}</Text>
      </View>
      {swap.quote?.status === 'loading' && (
        <View style={styles.status} testID='chat-swap-loading'>
          <Spinner size={14} tone='muted' />
          <Text variant='meta' color='secondary'>Getting a quote…</Text>
        </View>
      )}
      {swap.quote?.status === 'unavailable' && <Text variant='meta' color='secondary' testID='chat-swap-unavailable'>No quote available right now. The swap screen can try again.</Text>}
      {swap.quote?.status === 'expired' && <Text variant='meta' color='secondary' testID='chat-swap-expired'>This estimate has expired. The swap screen gets a fresh quote.</Text>}
      {swap.quote?.status === 'ready' && (
        <View style={styles.rows}>
          {swap.quote.rows.map(row => <KeyValueRow key={row.label} label={row.label} value={row.value} />)}
        </View>
      )}
      {swap.quote?.warning ? <InlineAlert tone='warning' title={swap.quote.warning} /> : null}
      {swap.flow && (
        <View style={styles.rows} testID='chat-swap-progress' accessibilityLiveRegion='polite'>
          {swap.flow.steps.map((step, index) => (
            <KeyValueRow key={step.label} label={`${index + 1}. ${step.label}`} value={step.status} />
          ))}
          {swap.flow.notice && <Text variant='meta' color='secondary'>{swap.flow.notice}</Text>}
        </View>
      )}
      {onOpen && (!swap.flow || swap.flow.action) && (
        <Button label={swap.flow?.action === 'unwrap' ? 'Review unwrap' : swap.flow ? 'Review swap' : 'Open swap'} size='compact' onPress={onOpen} testID='chat-swap-open' />
      )}
    </View>
  );
};
