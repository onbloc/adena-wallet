import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button, Text } from '../../atoms';
import { ChatSwapView } from '../../view-models';
import { useStyles } from './chat-swap-card.styles';

export interface ChatSwapCardProps {
  swap: ChatSwapView;
  onOpen: () => void;
}

// A swap the assistant understood: the swap screen quotes it and asks for confirmation, so nothing is signed here.
export const ChatSwapCard = ({ swap, onOpen }: ChatSwapCardProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.card} testID='chat-swap'>
      <View style={styles.header}>
        <Text variant='row'>{swap.title}</Text>
        <Text variant='meta' color='secondary'>The swap screen shows the quote. Nothing is swapped until you confirm there.</Text>
      </View>
      <Button label='Open swap' size='compact' onPress={onOpen} testID='chat-swap-open' />
    </View>
  );
};
