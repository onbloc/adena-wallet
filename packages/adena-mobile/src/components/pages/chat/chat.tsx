import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { FlatList, Keyboard, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Chip, IconButton, Text } from '../../atoms';
import { BottomSheet, ChatBubble, ChatComposer, Screen, TopBar, TransactionReviewSheet, TransactionReviewSheetProps } from '../../molecules';
import { ChatMessageView, ChatSwapView } from '../../view-models';
import { useStyles } from './chat.styles';
import { ChatSessionCards, ChatSessionControls, ChatSessionProps, ChatSessionReview } from './chat-session';
import { ChatUsage, ChatUsageView } from './chat-usage';

export type { ChatUsageView } from './chat-usage';

export interface ChatProps {
  usage?: ChatUsageView;
  onUsageAction?: () => void;
  onOpenSettings?: () => void;
  messages: ChatMessageView[];
  input: string;
  onChangeInput: (value: string) => void;
  sending: boolean;
  sendDisabled?: boolean;
  sendNotice?: string;
  onSend: () => void;
  // Sends a line of the latest reply the user is asked to send back (a swap's terms) as their own message.
  onSendLine?: (line: string) => void;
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
  onOpenTransaction: (messageId: string, key: string) => void;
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

// The latest reply that has words, while the user has not answered it: only its lines can be confirmed with a tap.
const unansweredReplyId = (messages: ChatMessageView[]): string | undefined => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') {
      return undefined;
    }

    if (messages[index].text.length > 0) {
      return messages[index].id;
    }
  }

  return undefined;
};

const keyExtractor = (message: ChatMessageView): string => message.id;

// Lets a card finish laying out its image before the list scrolls to the end.
const ARTWORK_SCROLL_DELAY_MS = 150;
// How far from the end still counts as reading the latest reply.
const FOLLOW_THRESHOLD = 80;

// Keep room for the grabber, a two-line title and the sheet's padding on short screens.
const SETTINGS_SHEET_CHROME_HEIGHT = 144;
const SETTINGS_BODY_HEIGHT_RATIO = 0.58;

// Assistant conversation: transcript and composer, plus the settings and review sheets.
export const Chat = ({
  usage,
  onUsageAction,
  onOpenSettings,
  messages,
  input,
  onChangeInput,
  sending,
  sendDisabled,
  sendNotice,
  onSend,
  onSendLine,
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
  // Follows new content only while the reader is at the end; growing an earlier card (Show more) must not pull them down.
  const followRef = useRef(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const settingsMaxHeight = Math.max(0, Math.min(height * SETTINGS_BODY_HEIGHT_RATIO, height - top - bottom - SETTINGS_SHEET_CHROME_HEIGHT));

  // The artwork fills in after the cards appear and can push the end further; follow it once each image has settled.
  const artworkKey = messages.at(-1)?.nfts?.map(nft => `${nft.imageUri ?? ''}|${nft.imageLoading}`).join(',');

  useEffect(() => {
    if (!artworkKey) {
      return undefined;
    }

    const timer = setTimeout(() => followRef.current && listRef.current?.scrollToEnd({ animated: true }), ARTWORK_SCROLL_DELAY_MS);

    return (): void => clearTimeout(timer);
  }, [artworkKey]);

  const confirmableId = unansweredReplyId(messages);

  const renderMessage = ({ item }: { item: ChatMessageView }): ReactElement => {
    const bubble = <ChatBubble message={item} onSendLine={item.id === confirmableId ? onSendLine : undefined} sendLineDisabled={sending || sendDisabled} onReviewDraft={onReviewDraft} onDismissDraft={onDismissDraft} onViewActivity={onOpenActivity} onOpenNft={onOpenNft} onOpenTransaction={onOpenTransaction} onOpenAsset={onOpenAsset} onOpenSwap={onOpenSwap} onCopyValue={onCopyValue} onOpenExplorer={onOpenExplorer} />;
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
    <TopBar
      title='Assistant'
      onBack={onBack}
      trailing={(
        <View style={styles.trailing}>
          <IconButton icon='activity' accessibilityLabel='Chat history' onPress={onOpenHistory} testID='chat-history' />
          <IconButton icon='edit' accessibilityLabel='New chat' disabled={messages.length === 0 || sending} onPress={onNewChat} testID='chat-new' />
          {(usage || sessions) && (
            <IconButton
              icon='settings'
              accessibilityLabel='Assistant settings'
              testID='chat-settings'
              onPress={(): void => {
                Keyboard.dismiss();
                setSettingsOpen(true);
                onOpenSettings?.();
              }}
            />
          )}
        </View>
      )}
    />
  );

  const footer = (
    <>
      {sendNotice && <Text variant='meta' color='secondary' align='center' accessibilityLiveRegion='polite' testID='chat-send-notice'>{sendNotice}</Text>}
      <ChatComposer
        value={input}
        onChangeText={onChangeInput}
        sending={sending}
        sendDisabled={sendDisabled}
        // Sending always brings the reply into view, even from an earlier part of the list.
        onSend={(): void => {
          followRef.current = true;
          onSend();
        }}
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
    <Screen scrollable={false} header={header} footer={settingsOpen ? undefined : footer} testID='chat-page'>
      <FlatList
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={messages}
        keyExtractor={keyExtractor}
        renderItem={renderMessage}
        ListEmptyComponent={empty}
        onContentSizeChange={() => followRef.current && listRef.current?.scrollToEnd({ animated: true })}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          followRef.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - FOLLOW_THRESHOLD;
        }}
        scrollEventThrottle={100}
        keyboardShouldPersistTaps='handled'
      />
      <BottomSheet visible={settingsOpen} title='Assistant settings' onClose={(): void => setSettingsOpen(false)}>
        <ScrollView
          style={[styles.settingsScroll, { maxHeight: settingsMaxHeight }]}
          contentContainerStyle={styles.settingsContent}
          keyboardShouldPersistTaps='handled'
          nestedScrollEnabled
        >
          {usage && <ChatUsage usage={usage} onAction={onUsageAction} />}
          {sessions && <ChatSessionControls {...sessions} />}
        </ScrollView>
      </BottomSheet>
      {review && <TransactionReviewSheet {...review} />}
      {sessions?.review && <ChatSessionReview review={sessions.review} session={sessions.session} now={sessions.now} />}
    </Screen>
  );
};
