import React, { ReactElement } from 'react';
import { FlatList } from 'react-native';

import { ChatBubble, Screen, TopBar } from '../../molecules';
import { ChatMessageView, ChatSwapView } from '../../view-models';
import { useStyles } from './chat-history-detail.styles';

export interface ChatHistoryDetailPageProps {
  // e.g. "Dec 4, 2026, 6:06 PM".
  title: string;
  messages: ChatMessageView[];
  empty: ReactElement;
  onBack: () => void;
  // The cards open what they show, as in the live chat.
  onOpenActivity: () => void;
  onOpenNft: (key: string) => void;
  onOpenTransaction: (messageId: string, key: string) => void;
  onOpenAsset: (key: string) => void;
  onOpenSwap?: (swap: ChatSwapView) => void;
  onCopyValue: (value: string, message?: string) => void;
  onOpenExplorer: (url: string) => void;
}

const keyExtractor = (message: ChatMessageView): string => message.id;

// An earlier conversation, drawn as it was in the chat but read-only: no composer, nothing to review or send.
export const ChatHistoryDetailPage = ({ title, messages, empty, onBack, onOpenActivity, onOpenNft, onOpenTransaction, onOpenAsset, onOpenSwap, onCopyValue, onOpenExplorer }: ChatHistoryDetailPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <Screen scrollable={false} testID='chat-history-detail-page' header={<TopBar title={title} onBack={onBack} />}>
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.content}
        data={messages}
        keyExtractor={keyExtractor}
        keyboardShouldPersistTaps='handled'
        ListEmptyComponent={empty}
        renderItem={({ item }) => (
          <ChatBubble
            message={item}
            onViewActivity={onOpenActivity}
            onOpenNft={onOpenNft}
            onOpenTransaction={onOpenTransaction}
            onOpenAsset={onOpenAsset}
            onOpenSwap={onOpenSwap}
            onCopyValue={onCopyValue}
            onOpenExplorer={onOpenExplorer}
          />
        )}
      />
    </Screen>
  );
};
