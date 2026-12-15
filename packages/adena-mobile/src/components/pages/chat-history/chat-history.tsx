import React, { ReactElement } from 'react';
import { ActivityIndicator, FlatList } from 'react-native';

import { Button } from '../../atoms';
import { EmptyState, ListRow, Screen, TopBar } from '../../molecules';
import { ChatHistoryItemView } from '../../view-models';
import { useStyles } from './chat-history.styles';

interface ChatHistoryPageProps {
  conversations: (ChatHistoryItemView & { startedAt: string })[];
  onOpen: (id: string, startedAt: string) => void;
  available: boolean;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  moreLabel: string;
  loadingMore: boolean;
  onLoadMore?: () => void;
  onBack: () => void;
}

const keyExtractor = (item: ChatHistoryItemView): string => item.id;

export const ChatHistoryPage = ({ conversations, onOpen, available, loading, failed, onRetry, moreLabel, loadingMore, onLoadMore, onBack }: ChatHistoryPageProps): ReactElement => {
  const styles = useStyles();
  let empty: ReactElement | undefined;

  if (!available) {
    empty = <EmptyState title='History unavailable' description='Use a signing account on a supported network to view chat history.' />;
  }
  else if (loading) {
    empty = <ActivityIndicator accessibilityLabel='Loading history' />;
  }
  else if (failed) {
    empty = <EmptyState title='Couldn’t load history' actionLabel='Try again' onAction={onRetry} />;
  }
  else if (!onLoadMore) {
    empty = <EmptyState title='No earlier conversations' description='Conversations you have with the assistant are kept here.' />;
  }

  return (
    <Screen scrollable={false} testID='chat-history-page' header={<TopBar title='History' onBack={onBack} />}>
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        data={conversations}
        keyExtractor={keyExtractor}
        keyboardShouldPersistTaps='handled'
        renderItem={({ item }) => <ListRow label={item.title} description={item.subtitle} onPress={() => onOpen(item.id, item.startedAt)} testID={`chat-history-${item.id}`} />}
        ListEmptyComponent={empty}
        ListFooterComponent={loadingMore
          ? <ActivityIndicator accessibilityLabel='Loading more conversations' />
          : onLoadMore ? <Button label={moreLabel} onPress={onLoadMore} tone='secondary' /> : undefined}
      />
    </Screen>
  );
};
