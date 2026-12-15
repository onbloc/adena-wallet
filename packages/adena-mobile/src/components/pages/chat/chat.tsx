import React, { ReactElement, useEffect, useRef } from 'react';
import { FlatList, View } from 'react-native';

import { Chip, IconButton, Text } from '../../atoms';
import { ChatBubble, ChatComposer, Screen, TopBar, TransactionReviewSheet, TransactionReviewSheetProps } from '../../molecules';
import { ChatMessageView, ChatSwapView } from '../../view-models';
import { useStyles } from './chat.styles';
import { ChatSessionCards, ChatSessionControls, ChatSessionProps, ChatSessionReview } from './chat-session';
import { ChatUsage, ChatUsageView } from './chat-usage';

export type { ChatUsageView } from './chat-usage';

export interface ChatProps {
  usage?: ChatUsageView;
  onUsageAction?: () => void;
  messages: ChatMessageView[];
  input: string;
  onChangeInput: (value: string) => void;
  sending: boolean;
  sendDisabled?: boolean;
  sendNotice?: string;
  onSend: () => void;
  onStop: () => void;
  // Only enabled when there are messages and no reply is streaming.
  onNewChat: () => void;
  onBack: () => void;
  // Opens the earlier conversations.
  onOpenHistory: () => void;
  // Draft cards and the swap card appear only when the assistant hands such an action over.
  onReviewDraft?: (draftId: string) => void;
  onDismissDraft?: (draftId: string) => void;
  // From a transfer that is still pending or whose outcome is unknown.
  onOpenActivity: () => void;
  // A card of the NFTs a lookup returned; `key` is the card's `NftCardView.key`.
  onOpenNft: (key: string) => void;
  // A row of the transactions a lookup returned; `key` is the row's `ActivityItemView.key` (the hash).
  onOpenTransaction: (key: string) => void;
  // A row of the balances a lookup returned; `key` is the row's `AssetItemView.key` (the token id).
  onOpenAsset: (key: string) => void;
  // The card of a swap the assistant handed over.
  onOpenSwap?: (swap: ChatSwapView) => void;
  // The transaction card: copy a full value, open the explorer.
  onCopyValue: (value: string, message?: string) => void;
  onOpenExplorer: (url: string) => void;
  // When set, the review sheet is shown.
  review?: TransactionReviewSheetProps;
  sessions?: ChatSessionProps;
  // Empty-state chips.
  suggestions?: string[];
  onSelectSuggestion?: (text: string) => void;
}

const keyExtractor = (message: ChatMessageView): string => message.id;

// Lets a card finish laying out its image before the list scrolls to the end.
const ARTWORK_SCROLL_DELAY_MS = 150;

// Assistant conversation: transcript and composer, plus the review sheet.
export const Chat = ({
  usage,
  onUsageAction,
  messages,
  input,
  onChangeInput,
  sending,
  sendDisabled,
  sendNotice,
  onSend,
  onStop,
  onNewChat,
  onBack,
  onOpenHistory,
  onReviewDraft,
  onDismissDraft,
  review,
  sessions,
  onOpenActivity,
  onOpenNft,
  onOpenTransaction,
  onOpenAsset,
  onOpenSwap,
  onCopyValue,
  onOpenExplorer,
  suggestions,
  onSelectSuggestion,
}: ChatProps): ReactElement => {
  const styles = useStyles();
  const listRef = useRef<FlatList<ChatMessageView>>(null);

  // The artwork fills in after the cards appear and can push the end further; follow it once each image has settled.
  const artworkKey = messages.at(-1)?.nfts?.map(nft => `${nft.imageUri ?? ''}|${nft.imageLoading}`).join(',');

  useEffect(() => {
    if (!artworkKey) {
      return undefined;
    }

    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), ARTWORK_SCROLL_DELAY_MS);

    return (): void => clearTimeout(timer);
  }, [artworkKey]);

  const renderMessage = ({ item }: { item: ChatMessageView }): ReactElement => {
    const bubble = <ChatBubble message={item} onReviewDraft={onReviewDraft} onDismissDraft={onDismissDraft} onViewActivity={onOpenActivity} onOpenNft={onOpenNft} onOpenTransaction={onOpenTransaction} onOpenAsset={onOpenAsset} onOpenSwap={onOpenSwap} onCopyValue={onCopyValue} onOpenExplorer={onOpenExplorer} />;
    const entries = sessions?.entries.get(item.id);

    return sessions && entries
      ? (
          <View style={styles.proposalMessage}>
            {bubble}
            <ChatSessionCards
              entries={entries}
              now={sessions.now}
              busy={sessions.busy}
              onReview={sessions.onReview}
              onReject={sessions.onReject}
              onCheckResult={sessions.onCheckResult}
            />
          </View>
        )
      : bubble;
  };

  const header = (
    <>
      <TopBar
        title='Assistant'
        onBack={onBack}
        trailing={(
          <View style={styles.trailing}>
            <IconButton icon='activity' accessibilityLabel='Chat history' onPress={onOpenHistory} testID='chat-history' />
            <IconButton icon='edit' accessibilityLabel='New chat' disabled={messages.length === 0 || sending} onPress={onNewChat} testID='chat-new' />
          </View>
        )}
      />
      {usage && <ChatUsage usage={usage} onAction={onUsageAction} />}
    </>
  );

  const footer = (
    <>
      {sessions && <ChatSessionControls {...sessions} />}
      {sendNotice && <Text variant='meta' color='secondary' align='center' accessibilityLiveRegion='polite' testID='chat-send-notice'>{sendNotice}</Text>}
      <ChatComposer
        value={input}
        onChangeText={onChangeInput}
        sending={sending}
        sendDisabled={sendDisabled}
        onSend={onSend}
        onStop={onStop}
      />
    </>
  );

  const empty = (
    <View style={styles.empty} testID='chat-empty'>
      <Text variant='section' align='center'>Ask about your wallet</Text>
      <Text variant='body' color='secondary' align='center'>Check balances, look up activity and NFTs, or search for a token.</Text>
      {suggestions && suggestions.length > 0 && (
        <View style={styles.suggestions}>
          {/* Chip is alignSelf flex-start, so a wrapper keeps each one centered */}
          {suggestions.map(text => <View key={text}><Chip label={text} disabled={!onSelectSuggestion} onPress={() => onSelectSuggestion?.(text)} /></View>)}
        </View>
      )}
    </View>
  );

  return (
    <Screen scrollable={false} header={header} footer={footer} testID='chat-page'>
      <FlatList
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={messages}
        keyExtractor={keyExtractor}
        renderItem={renderMessage}
        ListEmptyComponent={empty}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
        keyboardShouldPersistTaps='handled'
      />
      {review && <TransactionReviewSheet {...review} />}
      {sessions?.review && <ChatSessionReview review={sessions.review} session={sessions.session} now={sessions.now} />}
    </Screen>
  );
};
