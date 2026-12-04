import React, { ReactElement } from 'react';
import { FlatList } from 'react-native';

import { IconButton } from '../../atoms';
import { Dialog, EmptyState, ListRow, Screen, TopBar } from '../../molecules';
import { ChatHistoryItemView } from '../../view-models';
import { useStyles } from './chat-history.styles';

export interface ChatHistoryPageProps {
  conversations: ChatHistoryItemView[];
  onOpen: (id: string) => void;
  // Asks first; deleting every earlier conversation cannot be undone.
  confirmingClear: boolean;
  onRequestClear: () => void;
  onConfirmClear: () => void;
  onCancelClear: () => void;
  onBack: () => void;
}

const keyExtractor = (item: ChatHistoryItemView): string => item.id;

// The earlier conversations with the assistant, newest first.
export const ChatHistoryPage = ({ conversations, onOpen, confirmingClear, onRequestClear, onConfirmClear, onCancelClear, onBack }: ChatHistoryPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <Screen
      scrollable={false}
      testID='chat-history-page'
      header={(
        <TopBar
          title='History'
          onBack={onBack}
          trailing={<IconButton icon='trash' accessibilityLabel='Delete history' disabled={conversations.length === 0} onPress={onRequestClear} testID='chat-history-clear' />}
        />
      )}
    >
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        data={conversations}
        keyExtractor={keyExtractor}
        keyboardShouldPersistTaps='handled'
        renderItem={({ item }) => <ListRow label={item.title} description={item.subtitle} onPress={() => onOpen(item.id)} testID={`chat-history-${item.id}`} />}
        ListEmptyComponent={<EmptyState title='No earlier conversations' description='Conversations you have with the assistant are kept here.' />}
      />
      <Dialog
        visible={confirmingClear}
        title='Delete history?'
        description='Every earlier conversation with the assistant is deleted from this device. This cannot be undone.'
        confirmLabel='Delete'
        destructive
        onConfirm={onConfirmClear}
        onCancel={onCancelClear}
      />
    </Screen>
  );
};
