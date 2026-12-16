import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { swapConfirmationLines } from '../../../utils/swap-confirmation';
import { Icon, Spinner, Text } from '../../atoms';
import { ChatDraftView, ChatMessageView, ChatSwapView, ChatToolView } from '../../view-models';
import { ActivityList } from '../activity-list';
import { ChatAssetList, ChatOwnerLabel } from '../chat-asset-list';
import { ChatConfirmLine } from '../chat-confirm-line';
import { ChatDraftCard } from '../chat-draft-card';
import { ChatLookupCard } from '../chat-lookup-card';
import { ChatNftGrid } from '../chat-nft-grid';
import { ChatRankingList } from '../chat-ranking-list';
import { ChatSwapCard } from '../chat-swap-card';
import { ChatTransactionCard } from '../chat-transaction-card';
import { InlineAlert } from '../inline-alert';
import { useStyles } from './chat-bubble.styles';

export interface ChatBubbleProps {
  message: ChatMessageView;
  onReviewDraft?: (draftId: string) => void;
  onDismissDraft?: (draftId: string) => void;
  onViewActivity?: () => void;
  onOpenNft?: (key: string) => void;
  // The message id says which card the row belongs to.
  onOpenTransaction?: (messageId: string, key: string) => void;
  onOpenAsset?: (key: string) => void;
  onOpenSwap?: (swap: ChatSwapView) => void;
  // For the transaction card: copy a full value, open the explorer.
  onCopyValue?: (value: string, message?: string) => void;
  onOpenExplorer?: (url: string) => void;
  // Sends a line the reply asked the user to send back (a swap's terms); without it the line is only text.
  onSendLine?: (line: string) => void;
  sendLineDisabled?: boolean;
}

const ToolChip = ({ tool }: { tool: ChatToolView }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.tool} accessibilityLabel={`${tool.label}, ${tool.status}`}>
      {tool.status === 'running' && <Spinner size={14} tone='muted' />}
      {tool.status === 'done' && <Icon name='check' size={14} color={colors.status.success} />}
      {tool.status === 'error' && <Icon name='error' size={14} color={colors.status.error} />}
      <Text variant='meta' color='secondary'>{tool.label}</Text>
    </View>
  );
};

// Structured cards replace the assistant's raw reply.
export const ChatBubble = ({ message, onReviewDraft, onDismissDraft, onViewActivity, onOpenNft, onOpenTransaction, onOpenAsset, onOpenSwap, onCopyValue, onOpenExplorer, onSendLine, sendLineDisabled }: ChatBubbleProps): ReactElement => {
  const styles = useStyles();
  const isUser = message.role === 'user';
  const hasCard = Boolean(message.assets?.length || message.nfts?.length || message.activities?.length || message.transaction || message.lookup || message.ranking || message.drafts?.length || message.swap);
  // Only what the wallet verified decides what is signed, so the model's own words about a proposal are not shown next to
  // it. A lookup's card replaces a reply that only repeats it: one lookup, drawn. The text stays when it can say more than
  // the card shows: a tool that drew nothing (a failed lookup, a price, chain activity), or several lookups the reply may
  // compare or add up, even when they share one card.
  const repeatsCard = !isUser && Boolean(
    message.drafts?.length || message.swap
    || (message.tools?.filter(tool => tool.drawn).length === 1 && !message.tools.some(tool => tool.status !== 'running' && !tool.drawn)),
  );
  const hasBody = !repeatsCard && (message.text.length > 0 || message.streaming);
  const confirmLines = onSendLine && !isUser && !message.streaming ? swapConfirmationLines(message.text) : [];
  const handleReview = (draft: ChatDraftView): void => onReviewDraft?.(draft.id);
  const handleDismiss = (draft: ChatDraftView): void => onDismissDraft?.(draft.id);

  return (
    <View style={[styles.row, isUser ? styles.rowUser : styles.rowAssistant]} testID={`chat-bubble-${message.id}`}>
      {hasBody && (
        <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleAssistant]}>
          {message.text.length > 0
            ? <Text variant='body' color={isUser ? 'inverse' : 'primary'} selectable>{message.streaming ? `${message.text} ▍` : message.text}</Text>
            : <Text variant='body' color='secondary' accessibilityLabel='Assistant is typing' testID='chat-typing'>…</Text>}
        </View>
      )}
      {confirmLines.map(line => <ChatConfirmLine key={line} line={line} disabled={sendLineDisabled} onPress={onSendLine!} />)}
      {message.tools && message.tools.length > 0 && (
        <View style={styles.tools}>
          {message.tools.map(tool => <ToolChip key={tool.id} tool={tool} />)}
        </View>
      )}
      {(hasCard || message.warnings?.length || message.error)
        ? (
            <View style={styles.attachments}>
              {message.warnings?.map(warning => <InlineAlert key={warning} tone='warning' title={warning} />)}
              {message.drafts?.map(draft => (
                <ChatDraftCard
                  key={draft.id}
                  draft={draft}
                  onReview={() => handleReview(draft)}
                  onDismiss={() => handleDismiss(draft)}
                  onViewActivity={() => onViewActivity?.()}
                />
              ))}
              {message.assets?.length ? <ChatAssetList items={message.assets} owner={message.assetsOwner} openKeys={message.assetsOpenKeys} onOpen={(key): void => onOpenAsset?.(key)} /> : null}
              {message.swap ? <ChatSwapCard swap={message.swap} onOpen={onOpenSwap && ((): void => onOpenSwap(message.swap!))} /> : null}
              {message.nfts?.length
                ? (
                    <View style={styles.owned} testID='chat-nfts-owned'>
                      {message.nftsOwner && <ChatOwnerLabel owner={message.nftsOwner} testID='chat-nfts-owner' />}
                      <ChatNftGrid items={message.nfts} more={message.nftsMore} onOpen={key => onOpenNft?.(key)} />
                    </View>
                  )
                : null}
              {message.activities?.length
                ? (
                    <View style={styles.owned} testID='chat-activities'>
                      {message.activitiesOwner && <ChatOwnerLabel owner={message.activitiesOwner} testID='chat-activities-owner' />}
                      <ActivityList sections={message.activities} loading={false} supported hasMore={false} loadingMore={false} onLoadMore={() => undefined} onOpen={key => onOpenTransaction?.(message.id, key)} />
                    </View>
                  )
                : null}
              {message.lookup ? <ChatLookupCard lookup={message.lookup} /> : null}
              {message.ranking ? <ChatRankingList ranking={message.ranking} /> : null}
              {message.transaction ? <ChatTransactionCard transaction={message.transaction} onCopy={(value, text) => onCopyValue?.(value, text)} onOpenExplorer={url => onOpenExplorer?.(url)} /> : null}
              {message.notices?.map(notice => <Text key={notice} variant='meta' color='secondary'>{notice}</Text>)}
              {message.error && <InlineAlert tone='error' title={message.error} />}
            </View>
          )
        : null}
    </View>
  );
};
